import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {CommandDirectory} from '../../../../packages/sr-sdk/src/stage/commands';
import {ComposerButton} from '../../../../packages/sr-sdk/src/stage/composer-button';
import {SessionRuntime} from '../../../../packages/sr-sdk/src/stage/runtime';
import {contrast, resolveTheme} from '@sillyrealms/sdk/theme-palette';
import {readThemeDirectory} from '@sillyrealms/sdk/theme-directory';
import {applyAppearance} from '../../src/styles/theme-colors';
import {PlatformComposer} from '../../src/frame/PlatformComposer';
import {Badge} from '../../src/components/ui/Field';
import '../../src/styles/tokens.css';
import '../../src/styles/components.css';
import '../../src/frame.css';

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw Error(message);
}
function element(selector: string) {
  const node = document.querySelector<HTMLElement>(selector);
  check(node, 'Missing '+selector);
  return node;
}
function paint(selector: string) { return getComputedStyle(element(selector)); }

const rules = `
  .sr-composer-editor {color:#123456}
  .sr-composer-placeholder {color:#888888}
  .sr-composer-button[aria-pressed="true"] {border-color:#356890}
  .sr-command-menu {border-radius:2px}
  .sr-command-option {border-radius:3px}
  .sr-command-option[aria-selected="true"] {background-color:#557799}
  .sr-command-option[aria-disabled="true"] {color:#987654}
  .sr-preset-section {border-radius:7px}
`;
function appearance(css: string) {
  const {definition,sheet} = readThemeDirectory({
    manifest:{id:'fixture',name:{'zh-CN':'测试',en:'Test',ja:'テスト'},version:'1.0.0',author:'SR'},
    css:'.theme-dark {}\n'+css,
  });
  const {mode,colors} = resolveTheme(definition);
  const values = Object.fromEntries(Object.entries(colors).map(([key,value]) => ['--'+key,value]));
  check(applyAppearance({version:1,mode,colors:values,sheet}), 'Frame rejected appearance');
}

async function run() {
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  const commands = new CommandDirectory();
  const owner = {kind:'world' as const,id:'fixture'};
  const bind = ():never => { throw Error('Unexpected command execution'); };
  const entry = commands.register(owner,{id:'a',title:'A',placeholder:'参数',color:'#abc',execute(){}},bind);
  commands.register(owner,{id:'b',title:'B',disabledReason:'暂不可用',execute(){}},bind);
  const runtime = new SessionRuntime(bind,async () => ({items:[],hasMore:false,nextCursor:null,activeRunId:null,tipEntryId:null}));
  const channel = new MessageChannel();
  const container = element('#root');
  container.dataset.srThemeSurface = '';
  const root = createRoot(container);
  const names = '长名称翻訳LongUnbrokenIdentifier'.repeat(5);
  await act(async () => root.render(<>
    <PlatformComposer runtime={runtime} channel={channel.port1} commands={commands} buttons={[
      <ComposerButton key="one" pressed>SDK</ComposerButton>,
      <ComposerButton key="two" pressed style={{borderColor:'tomato'}}>作者</ComposerButton>,
    ]}/>
    <div className="author sr-command-menu sr-preset-section" style={{width:88}}>
      <Badge overflow="wrap">{names}</Badge><Badge overflow="truncate">{names}</Badge>
    </div>
  </>));
  appearance('');
  const pressed=paint('.sr-composer-button');
  check(pressed.borderTopColor===pressed.color,'Default pressed edge: '+pressed.borderTopColor+' / '+pressed.color);
  appearance(rules);
  const editor = element('.cm-content');
  check(paint('.cm-content').color==='rgb(18, 52, 86)','Editor text');
  check(paint('.sr-composer-placeholder').color==='rgb(136, 136, 136)','Empty prompt');
  check(editor.getAttribute('aria-placeholder'), 'Missing accessible hint');
  check(paint('.sr-composer-button').borderTopColor==='rgb(53, 104, 144)','SDK button');
  check(paint('.sr-composer-button:nth-child(2)').borderTopColor==='rgb(255, 99, 71)','Author button');
  check(paint('.author').borderRadius==='0px', 'Author scene picked up platform styles');
  const wrap=element('[data-overflow=wrap]'), clipped=element('[data-overflow=truncate]');
  check(wrap.scrollWidth<=wrap.clientWidth && wrap.offsetHeight>clipped.offsetHeight,'Badge wrap');
  check(clipped.scrollWidth>clipped.clientWidth && paint('[data-overflow=truncate]').textOverflow==='ellipsis','Badge truncate');
  check(clipped.textContent===names,'Truncated accessible text');
  const composer='.sr-composer';
  check(paint(composer).backdropFilter==='blur(24px) saturate(1.8)', 'Default input glass: '+paint(composer).backdropFilter);
  await act(async () => runtime.edit('/'));
  const menu='.frame-composer .sr-command-menu';
  check(paint(menu).borderRadius==='2px' && paint('.sr-command-option').borderRadius==='3px','Command surfaces');
  check(paint('[aria-selected=true]').backgroundColor==='rgb(85, 119, 153)','Selected command');
  check(paint('.sr-command-option[aria-disabled=true]').color==='rgb(152, 118, 84)','Disabled command');
  editor.focus();
  await act(async () => editor.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,isComposing:true})));
  check(!!document.querySelector(menu),'IME Enter selected a command');
  await act(async () => editor.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true})));
  check(runtime.draft===entry.key+' ' && element('.sr-composer-placeholder').textContent==='参数','Chip and argument prompt');
  check(paint('.sr-composer-placeholder').color==='rgb(136, 136, 136)','Argument prompt color');

  for (const color of ['#000','#fff','#757575','#767676','#777777','#abc',undefined,'invalid']) {
    await act(async () => commands.update(entry,{...entry.definition,color}));
    const chip = paint('[id$="-chip"]');
    check(contrast(chip.color,chip.backgroundColor)>=4.5,'Chip contrast '+color);
    if (color && color!=='invalid') {
      const reference=document.createElement('span');reference.style.color=color;
      check(chip.backgroundColor===reference.style.color,'Brand fill '+color);
    } else {
      check(chip.backgroundColor===paint(composer).getPropertyValue('--surface-raised').trim()
        || contrast(chip.backgroundColor,paint(composer).getPropertyValue('--surface-raised').trim())===1,'Theme chip fill');
    }
  }
  editor.focus();
  check(document.activeElement===editor, 'Editor focus before changing appearance: '+document.activeElement?.tagName);
  const saved = runtime.draft;
  appearance('body{--composer-material:solid;--radius-composer:7px}'+rules.replaceAll('#888888','#999999'));
  check(paint(composer).borderRadius==='7px' && paint(composer).backdropFilter==='none','Solid composer');
  check(!paint(composer).backgroundColor.startsWith('rgba') && paint('.sr-composer-button').backdropFilter==='none','Opaque material');
  check(editor===element('.cm-content'),'Hot switch remounted editor');
  check(document.activeElement===editor,'Hot switch lost focus');
  check(runtime.draft===saved && saved===entry.key+' ','Hot switch lost draft: '+JSON.stringify(runtime.draft));
  check(paint('.sr-composer-placeholder').color==='rgb(153, 153, 153)','Same-mode prompt update');
  await act(async () => element('.sr-composer button[aria-expanded=true]').click());
  check(paint('[data-composer-expand]').backdropFilter==='none','Collapsed solid');
  appearance('');
  check(paint('[data-composer-expand]').backdropFilter.includes('blur(24px)') && !document.documentElement.dataset.composerMaterial,'Removed material');
  await act(async () => root.unmount());
  commands.close();runtime.close();channel.port1.close();channel.port2.close();
}

run().then(() => document.title='passed', error => {
  document.title='failed';
  element('#result').textContent=String(error.stack ?? error);
});
