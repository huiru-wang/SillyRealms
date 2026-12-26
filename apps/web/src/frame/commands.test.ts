import {expect,it,vi} from 'vitest';
import {commands,dispatchCommand,isCommandDraft,parseCommand,resolveCommand,systemCommands} from './commands.js';

it.each([
  ['zh-CN','用量','会话状态'],['en','Usage','Session status'],['ja','使用量','セッション状態'],
] as const)('recognizes localized titles and fixed IDs in %s without an extension',(locale,usage,status)=>{
  const entries=systemCommands(id=>id==='usage'?usage:status);
  expect(entries.map(c=>c.item.id)).toEqual(['usage','status']);
  for(const c of entries){
    for(const key of [c.item.title,c.item.id]){
      const parsed=parseCommand('/'+key,entries,locale,'');
      expect(resolveCommand(parsed.matches,parsed.query)).toBe(c);
    }
  }
  expect(isCommandDraft('//usage')).toBe(false);
  expect(parseCommand('/usage more',entries,locale,'').args).toBe('more');
  expect(parseCommand('/status //line\n2',entries,locale,'//line\n2').args).toBe('//line\n2');
});

it('keeps an explicitly picked extension distinct from a system command after unmount',()=>{
  const registry=commands(()=>{});
  const owner={ownerKind:'plugin',providerId:'demo/test',ownerId:'demo/test',scope:'instance'} as const;
  const off=registry.register(owner,{id:'usage',title:'用量',execute(){}},async()=>{});
  const entries=systemCommands(id=>id==='usage'?'用量':'会话状态');
  function resolve(text:string,chip?:string){
    const parsed=parseCommand(text,[...entries,...registry.read()],'zh-CN','');
    return resolveCommand(parsed.matches,parsed.query,chip);
  }
  expect(resolve('/usage')?.group).toBe('system');
  expect(resolve('/用量')).toBeUndefined();
  expect(resolve('/usage args','/usage')?.group).toBe('plugin');
  off();
  expect(resolve('/usage args','/usage')).toBeUndefined();
  expect(resolve('/usage')?.group).toBe('system');
});

function registerProbe(execute:(args:string,signal:AbortSignal)=>Promise<void>){
  const registry=commands(()=>{});
  const owner={ownerKind:'world',providerId:'world',ownerId:'demo',scope:'instance'} as const;
  const off=registry.register(owner,{id:'probe',title:'测试',execute(){}},execute);
  return {command:registry.read()[0]!,off};
}

it('reports command throws and rejections without blocking another dispatch',async()=>{
  const report=vi.fn();
  const {command}=registerProbe(args=>{
    if(args==='sync')throw Error('sync');
    return Promise.reject(Error(args));
  });
  expect(dispatchCommand(command,'sync',report)).toBe(true);
  expect(dispatchCommand(command,'async',report)).toBe(true);
  expect(report).not.toHaveBeenCalled();
  await vi.waitFor(()=>expect(report).toHaveBeenCalledTimes(2));
  expect(report).toHaveBeenCalledWith(Error('sync'));
  expect(report).toHaveBeenCalledWith(Error('async'));
});

it('skips queued work and ignores late failures after command removal',async()=>{
  const report=vi.fn();
  let reject!:(error:Error)=>void;
  const task=new Promise<void>((_,fail)=>{reject=fail;});
  const execute=vi.fn(()=>task);
  const {command,off}=registerProbe(execute);
  dispatchCommand(command,'started',report);
  await Promise.resolve();
  dispatchCommand(command,'queued',report);
  off();
  expect(dispatchCommand(command,'removed',report)).toBe(false);
  reject(Error('late failure'));
  await new Promise(resolve=>setTimeout(resolve,0));
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute).toHaveBeenCalledWith('started',command.controller.signal);
  expect(command.controller.signal.aborted).toBe(true);
  expect(report).not.toHaveBeenCalled();
});
