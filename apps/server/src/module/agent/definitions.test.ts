import { describe, expect, it, vi } from 'vitest';
import { AgentRegistry, type AgentDefinition, parseAgent } from './definitions.js';
import { loadInitialData } from '../../infrastructure/initial-data/catalog.js';
import { renderTemplates } from '../../infrastructure/template-runtime/index.js';

function definition(): AgentDefinition {
  return {
    id: 'reader', name: 'Notes', contextProviders: ['notes'], tools: ['lookup'],
    nodes: [
      { id: 'past', type: 'context' },
      { id: 'query', type: 'template', role: 'system', content: '<%- note.title %>' },
      { id: 'text', type: 'input' },
    ],
    contextStrategy: { strategy: 'sliding_window', maxContextTokens: 4000, maxOutputTokens: 512, summaryPrompt: '' },
  };
}

describe('agent contributions', () => {
  it('parses the bundled document without requiring a workspace and rejects stale preset documents', () => {
    const entries = loadInitialData().agents;
    const registry = new AgentRegistry(entries);
    const agent = registry.require('narrative');
    expect(agent.nodes.map(node => node.type)).toEqual(['template','template','template','template','context','input']);
    expect(agent.tools).toEqual(['read_materials']);
    expect(Object.isFrozen(agent)).toBe(true);
    expect(Object.isFrozen(agent.nodes[0])).toBe(true);
    expect(() => registry.register({type:'narrative',name:'old',config:{schemaVersion:6,nodes:[]}})).toThrow();
    expect(() => new AgentRegistry([...entries,...entries])).toThrow('Duplicate');
    expect(() => registry.require('narrative', [agent])).toThrow('Duplicate');
  });

  it('keeps definitions scoped, immutable and addressable by ID even with identical names', () => {
    const registry = new AgentRegistry();
    const source = definition();
    const release = registry.register(source);
    const selected = registry.require('reader');
    source.nodes.splice(0);
    expect(selected.nodes).toHaveLength(3);
    expect(() => registry.register(definition())).toThrow('Duplicate');
    expect(registry.require('alt', [{ ...definition(), id:'alt' }]).name).toBe(selected.name);
    expect(() => registry.require('alt')).toThrow('Unavailable');
    release();
    registry.register(definition());
    release();
    expect(registry.require('reader')).toEqual(selected);
  });

  it.each([
    { nodes: [] },
    { nodes: [...definition().nodes, {type:'context',id:'second'}] },
    { nodes: [...definition().nodes, {type:'input',id:'second'}] },
    { nodes: [...definition().nodes, {type:'summary',id:'second'}] },
    { nodes: [...definition().nodes, {type:'template',id:'text',role:'system',content:'duplicate ID'}] },
    { nodes: [...definition().nodes, {type:'template',id:'syntax',role:'assistant',content:'<% if ( %>'}] },
    { tools:['lookup','lookup'] }, { contextProviders:['notes','notes'] },
    { contextStrategy:{...definition().contextStrategy,strategy:'rolling_summary'} },
    { contextStrategy:{...definition().contextStrategy,maxContextTokens:1} },
    { contextStrategy:{...definition().contextStrategy,maxOutputTokens:0} },
    { modelConfigId:'secret' }, { options:{ temperature:0 } },
  ])('rejects invalid slots, budgets, templates and model overrides %#', patch => {
    expect(() => parseAgent({ ...definition(), ...patch })).toThrow('Invalid AgentDefinition');
  });

  it('resolves only selected providers, once per invocation, and freezes JSON template values', async () => {
    const registry = new AgentRegistry();
    const selected = vi.fn(() => ({note:{title:'Read'}}));
    const unrelated = vi.fn(() => ({other:1}));
    const release = registry.registerProvider({id:'notes',resolve:selected});
    registry.registerProvider({id:'other',resolve:unrelated});
    await expect(registry.resolveProviders({...definition(),contextProviders:['missing']},{})).rejects.toThrow('Unavailable');
    expect(selected).not.toHaveBeenCalled();
    const data = await registry.resolveProviders(definition(),{ pluginId:'owner' });
    expect(selected).toHaveBeenCalledOnce();
    expect(unrelated).not.toHaveBeenCalled();
    expect(await renderTemplates({data,bodies:[],nodes:[{id:'note',prompt:'<%- note.title %> <%- Object.isFrozen(note) %>'}]})).toEqual(['Read true']);
    release();
    await expect(registry.resolveProviders(definition(),{pluginId:'owner'})).rejects.toThrow('Unavailable');
  });

  it('rejects colliding variables, non JSON values and executable keys without invoking accessors', async () => {
    const registry = new AgentRegistry();
    registry.registerProvider({id:'notes', resolve:()=>({key:'first'})});
    const getter = vi.fn(()=>'unsafe');
    const cases: Record<string,string | number>[] = [{key:'second'}, {yaml:1}, {'x); throw Error();//':2}, {bad:NaN}, {get x(){return getter();}}];
    for (const data of cases) {
      await expect(registry.resolveProviders({...definition(),contextProviders:['notes','extra']},{},
        [{id:'extra',resolve:()=>data}])).rejects.toThrow();
    }
    expect(getter).not.toHaveBeenCalled();
  });

  it('binds selected tools to this invocation and exposes only their public display', async () => {
    const registry = new AgentRegistry();
    const display = new Map();
    const resolve = vi.fn(({sessionId}:{sessionId?:string}) => sessionId);
    const release = registry.registerTool<object,string,string>({
      name:'lookup', label:'Lookup', description:'Read a public note', parameters:{type:'object'},
      errorDetails:()=>'error',
      execute:async(_,params,signal,update,ctx)=>({details:ctx,content:[{type:'text',text:'note'}]}),
      validateResult:result=>{if(!result.details) throw new Error('Missing details');},
      display:()=>({label:'Note',summary:'Found'}),
    },resolve);
    expect(registry.bindTools({...definition(),tools:[]},{sessionId:'permitted'})).toEqual([]);
    expect(resolve).not.toHaveBeenCalled();
    expect(registry.bindTools(definition(),{})).toEqual([]);
    const [tool] = registry.bindTools(definition(),{sessionId:'permitted'},[],display);
    const result = await tool!.execute('call',{});
    expect(result.details).toBe('permitted');
    expect(display.get('lookup')(result)).toEqual({label:'Note',summary:'Found'});
    release();
    expect(registry.bindTools(definition(),{sessionId:'permitted'})).toEqual([]);
  });
});
