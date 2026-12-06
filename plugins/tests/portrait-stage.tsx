import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createModuleLoader } from '../../packages/sr-ui-compiler/src/loader';
import { SessionRuntime } from '../../packages/sr-sdk/src/stage/runtime';
import { RuntimeContext, WorldContext } from '../../packages/sr-sdk/src/stage/context';
import * as SDK from '../../packages/sr-sdk/src/stage';
import { StageFrame } from '../../apps/web/src/frame/StageFrame';
import { PlatformComposer } from '../../apps/web/src/frame/PlatformComposer';
import { UIContext, UIState, useBoundState } from '../../packages/sr-sdk/src/stage/ui-state';
import type { StageSlot } from '../../packages/sr-sdk/src/stage-ui';
declare const INN_WORLD: Pick<ReturnType<typeof SDK.useSRWorld>, 'characters' | 'resources'>;
declare const BUTTON_MODULE: string;
import manifest from '../sillyrealms/character-sprite/manifest.json';
import frameStyles from '../../apps/web/src/frame.css';

declare const PORTRAIT_MODULE: string;
declare const INN_ASSETS: Record<string, string>;
const id = manifest.id;
const moduleId = id + '/CharacterSprite', buttonId = id + '/CharacterSpriteButton';
const state = new UIState();
const worldState = new UIState();
function DiceButton() {
  const [value, update] = SDK.useSRUIState('portrait.visible', 0);
  return <SDK.SR.ComposerButton className="author-dice" style={{color:'red'}} onClick={() => update(n => n + 1)}>掷骰 {value}</SDK.SR.ComposerButton>;
}
const port = new MessageChannel().port1;
const root = createRoot(document.getElementById('root')!);
const records = new Map([['r1', ['li-yuer:counting', 'keeper:tea', 'keeper:serving', 'hall-morning']]]);
const tip = 'r2';
const runtime = new SessionRuntime(async <T,>(method: string, data: object): Promise<T> => {
  if (method === 'runs.query') return {items:[tip, 'r1'].slice(0, 'limit' in data ? Number(data.limit) : 5).map(id => ({id,assistantEntryId:'assistant-'+id,status:'completed',messages:[]})),activeRunId:null,nextCursor:null} as T;
  if (method === 'plugin.runData.getRecord') {
    const runId = 'runId' in data ? String(data.runId) : '';
    return (records.has(runId) ? {runId,dataVersion:1,data:{spriteIds:records.get(runId)}} : null) as T;
  }
  throw Error('Unexpected ' + method);
});
const view = runtime.pluginView(id);
const loader = createModuleLoader({[moduleId]:PORTRAIT_MODULE,[buttonId]:BUTTON_MODULE}, {}, {react:React}, (source,module,require) =>
  new Function('module','exports','require',source)(module,module.exports,require),
  {owners:{[moduleId]:id,[buttonId]:id},sdkForPlugin:()=>({...SDK,useSRPlugin:()=>view,
    useSRUIState:<T,>(key:string,initial:T)=>useBoundState(state,key,initial)})});
const worldView = {...INN_WORLD, id:'inn', name:'小饭馆',stateRoots:{run:[],global:[],session:[]},
  queryGlobal:async()=>[],assetUrl:(ref:string|null|undefined)=>ref ? INN_ASSETS[ref] ?? 'about:blank' : null};
const worldButton = {id:'show-portraits',slot:'composer.button' as const,component:'Dice',module:'Dice',owner:'world'};
const extensions = [worldButton, ...manifest.ui.stage_extensions.map(entry=>({...entry, slot:entry.slot as StageSlot,owner:id,module:id+'/'+entry.component}))];
const paint = () => act(() => root.render(<WorldContext.Provider value={worldView}><RuntimeContext.Provider value={runtime}>
  <UIContext.Provider value={worldState}><style>{frameStyles}</style><StageFrame instances={{[id]:'test'}} extensions={extensions} store={owner=>owner==='world'?worldState:state} load={key=>key==='Dice'?DiceButton:loader(key)}
    composer={buttons=><PlatformComposer channel={port} runtime={runtime} buttons={buttons}/>}>
    <p>正文</p>
  </StageFrame></UIContext.Provider></RuntimeContext.Provider></WorldContext.Provider>));
const cast = () => [...document.querySelectorAll<HTMLImageElement>('.sr-portrait-float img')];
const check = (ok:unknown, detail:string) => { if (!ok) throw Error(detail); };
const turn = () => act(async () => runtime.accept({event:'plugin.runData.committed',data:{pluginId:id,runId:tip,assistantEntryId:'a'}}));
const click = (selector:string) => act(() => document.querySelector<HTMLButtonElement>(selector)!.click());

async function verify() {
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = 'test.css';
  await new Promise<void>((resolve,reject) => {
    stylesheet.onload = () => resolve();
    stylesheet.onerror = () => reject(Error('Composer stylesheet failed to load'));
    document.head.append(stylesheet);
  });
  await paint();
  await act(async () => runtime.connection(true));
  const toggle = '.frame-composer .sr-composer-button[aria-pressed]';
  const toggleBackground = () => getComputedStyle(document.querySelector(toggle)!).backgroundColor;
  const dice = document.querySelector<HTMLButtonElement>('.author-dice')!;
  check(dice.nextElementSibling?.matches(toggle) && !dice.hasAttribute('aria-pressed'), 'World action precedes plugin toggle');
  check(dice.type === 'button' && getComputedStyle(dice).color==='rgb(255, 0, 0)', 'Author label and style');
  check(getComputedStyle(dice.parentElement!).overflowX === 'auto', 'Capsule row scrolls horizontally');
  await click('.author-dice');
  await click('.author-dice');
  check(dice.textContent === '掷骰 2' && document.querySelector(toggle)?.getAttribute('aria-pressed')==='true', 'Two actions, isolated source state');
  const focus = () => cast()[0]?.alt;
  const bounds = () => document.querySelector('.sr-portrait-float')!.getBoundingClientRect();
  function touch(type:string, pointerId:number, clientX:number, clientY=100) {
    cast()[0].dispatchEvent(new PointerEvent(type, {pointerType:'touch', pointerId, clientX, clientY, bubbles:true}));
  }
  check(cast().length === 1 && focus()?.includes('李鱼儿'),'Start with the focus character');
  await Promise.all(cast().map(img => img.complete ? undefined : new Promise<void>((resolve,reject) => {
    img.addEventListener('load', () => resolve(), {once:true});
    img.addEventListener('error', () => reject(Error('Fixture image failed to load')), {once:true});
  })));
  check(cast()[0].naturalWidth > 0, 'Load real inn art');
  check(Math.abs(bounds().height - innerHeight * .30) < 2,'Default portrait height');
  await act(() => {
    touch('pointerdown',1,100); touch('pointerup',1,93);
    touch('pointerdown',1,100); touch('pointerup',1,45,190);
    touch('pointerdown',1,100); touch('pointercancel',1,35);
  });
  check(focus()?.includes('李鱼儿'), 'Tap, vertical movement and cancelled swipe preserve the character');
  await click('.sr-portrait-prev');
  check(focus()?.includes('掌柜'),'Previous wraps to last');
  await click('.sr-portrait-next');
  check(focus()?.includes('李鱼儿'),'Next wraps to first');
  await act(() => { touch('pointerdown',1,0); touch('pointerdown',2,80); touch('pointermove',2,240); touch('pointercancel',2,240); touch('pointerup',1,0); });
  const enlarged = bounds();
  check(enlarged.height > innerHeight * .3 && enlarged.height <= innerHeight * .5 + 1 && enlarged.width <= innerWidth * .5 + 1,'Pinch growth and stage size cap');
  check(enlarged.bottom <= document.querySelector('.frame-composer')!.getBoundingClientRect().top,'Composer clearance');
  await act(() => { touch('pointerdown',1,0); touch('pointerdown',2,100); touch('pointermove',2,1); touch('pointerup',2,1); touch('pointerup',1,0); });
  check(Math.abs(bounds().height - 96) <= 1, 'Pinch minimum');
  check(focus()?.includes('李鱼儿'), 'Pinching does not switch characters');
  await click('.sr-portrait-next');
  await turn();
  check(focus()?.includes('掌柜'),'Repeated notification preserves selection');
  const mouse = (type: string, x: number, y: number) => act(() => {
    cast()[0].dispatchEvent(new PointerEvent(type, {
      pointerType:'mouse', pointerId:1, button:0, buttons:type === 'pointerup' ? 0 : 1,
      clientX:x, clientY:y, bubbles:true, cancelable:true,
    }));
  });
  const before = bounds();
  await mouse('pointerdown', before.left + 8, before.top + 8);
  await mouse('pointermove', 50, 86);
  check(Math.abs(bounds().left - 42) < 2 && Math.abs(bounds().top - 78) < 2, 'Drag follows the grab point');
  await mouse('pointermove', -100, -100);
  check(Math.abs(bounds().left) < 1 && Math.abs(bounds().top) < 1, 'Drag stays within the stage');
  await mouse('pointermove', 50, 86);
  await mouse('pointerup', 50, 86);
  await mouse('pointermove', 200, 200);
  check(Math.abs(bounds().left - 42) < 2, 'Mouse release ends the drag');
  const activeColor = toggleBackground();
  await click(toggle);
  check(!cast().length && document.querySelector(toggle)?.getAttribute('aria-pressed')==='false','Hide with capsule');
  check(toggleBackground() !== activeColor, 'Hidden and shown states have distinct backgrounds');
  await click(toggle);
  check(focus()?.includes('掌柜') && Math.abs(bounds().height - 96) <= 1,'Reopen at selected character and size');
  check(Math.abs(bounds().left - 42) < 2 && Math.abs(bounds().top - 78) < 2, 'Reopen at the dragged position');
  await click(toggle);
  records.set(tip,['li-yuer:counting']);
  await turn();
  await click(toggle);
  check(focus()?.includes('李鱼儿') && !document.querySelector('.sr-portrait-nav'),'New group while hidden, single character');
  records.delete(tip);
  await act(async()=>runtime.accept({event:'message.deleted',data:{runId:tip}}));
  check(!!document.querySelector('.sr-portrait-nav'),'Regeneration restores predecessor');
  await act(() => root.render(null));
  records.set(tip,['keeper:tea']);
  await paint();
  check(focus()?.includes('掌柜'),'Re-entry restores current record');
  await act(() => runtime.connection(false));
  await act(async () => runtime.connection(true));
  check(focus()?.includes('掌柜'),'Reconnect');
  records.set(tip,['keeper:tea','li-yuer:counting','li-niaoer:serving']);
  await turn();
  async function swipe(from:number, to:number) {
    await act(() => { touch('pointerdown',1,from); touch('pointermove',1,to); touch('pointerup',1,to); });
  }
  await swipe(100,50);
  check(focus()?.includes('李鱼儿'), 'Swipe left selects next');
  await swipe(50,100);
  check(focus()?.includes('掌柜'), 'Swipe right selects previous');
  await swipe(50,100);
  check(focus()?.includes('李鸟儿'), 'Swipe right wraps to last');
  await click('[aria-label="收起输入框"]');
  check(!document.querySelector(toggle),'Capsules fold with composer');
  document.title='passed';
}
verify().catch(error=>{document.getElementById('result')!.textContent=String(error);});
