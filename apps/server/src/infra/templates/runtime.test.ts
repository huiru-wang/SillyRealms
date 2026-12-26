import { describe, expect, it } from 'vitest';
import { load as loadYaml } from 'js-yaml';
import { renderTemplates, type MaterialBody } from './index.js';

const data = {
  user: { id: 'keeper', name: '<阿青>', bio: '<%- missing %>' },
  state: { global: [], session: [{ id: '钱', value: 3 }] },
  characters: [{ id: 'keeper' }], lorebook: { entries: [{ id: 'hall' }] },
};

function render(prompts: string[], bodies: MaterialBody[] = [], signal?: AbortSignal) {
  return renderTemplates({ nodes: prompts.map((prompt, i) => ({ id: 'node-' + i, prompt })), data, bodies }, signal);
}

describe('context EJS execution', () => {
  it('formats JSON data as block YAML and preserves scalar types and multiline text', async () => {
    const value = { id: '钱袋', value: { coins: 0, codes: ['001', false, null] },
      rules: {}, items: [], description: '首行\n  次行\n\n' };
    const [text] = await render(['<%- yaml(' + JSON.stringify(value) + ') %>']);
    expect(text).toContain('description: |+\n');
    expect(loadYaml(text!)).toEqual(value);
    expect(await render(['<%- yaml(characters.map(({id, prompt}) => ({id, prompt}))) %>'])).toEqual(['- id: keeper\n']);
    await expect(render(['<%- yaml(undefined) %>'])).rejects.toThrow('node-0');
  });

  it('exposes yaml to agent and material nodes and reads material prompts lazily', async () => {
    const bodies: MaterialBody[] = [
      { path: ['characters',0,'prompt'], id: 'keeper', prompt: '正文\n<%- typeof yaml %>' },
      { path: ['lorebook','entries',0,'prompt'], id: 'hall', prompt: '<% throw Error("not selected for output") %>' },
    ];
    expect(await render(['<%- yaml(characters) %>', '<%- yaml(lorebook.entries.map(e => e.id)) %>'], bodies))
      .toEqual(['- id: keeper\n  prompt: |-\n    正文\n    function\n', '- hall\n']);
    // Templates may declare a helper of their own.
    expect(await render(["<% const yaml = () => 'custom'; %>", '<%- yaml() %>'])).toEqual(['', 'custom']);
  });

  it('shares declarations while collecting each node and discards them after the candidate', async () => {
    expect(await render(['<% const coins = state.session[0].value; let total = 0; %>',
      '<% for (let i = 1; i <= coins; i++) { total += i; } %><%- total %>', '<%= user.name %> / <%- user.bio %>']))
      .toEqual(['', '6', '&lt;阿青&gt; / <%- missing %>']);
    expect(await render(['<%- typeof coins %>:{{user.name}}'])).toEqual(['undefined:{{user.name}}']);
    await expect(render(['<% const a = 1 %>', '<% const a = 2 %>'])).rejects.toThrow('node-1');
  });

  it('evaluates each selected material on demand with its own locals and caches its output', async () => {
    const bodies: MaterialBody[] = [
      { path: ['characters',0,'prompt'], id: 'keeper', prompt: '<% const local = Math.random(); %><%- local %>' },
      { path: ['lorebook','entries',0,'prompt'], id: 'hall', prompt: '<% const local = typeof preset; %><%- local %>/<%- typeof user.bio %>' },
    ];
    expect(await render(['<% const preset = characters[0].prompt; %><%- preset === characters[0].prompt %>',
      '<%- lorebook.entries[0].prompt %>'], bodies)).toEqual(['true', 'undefined/string']);
    bodies[1]!.prompt = 'line one\n<% throw Error("unavailable") %>';
    expect(await render(['<%- lorebook.entries[0].id %>'], bodies)).toEqual(['hall']);
    await expect(render(['<% try { lorebook.entries[0].prompt } catch {} %>'], bodies)).rejects.toThrow('hall line 2: unavailable');
  });

  it('renders nested materials and reports a cycle with the material identifiers', async () => {
    const bodies: MaterialBody[] = [
      { path: ['characters',0,'prompt'], id: 'keeper', prompt: '<%- lorebook.entries[0].prompt %>' },
      { path: ['lorebook','entries',0,'prompt'], id: 'hall', prompt: '<%- user.bio %>' },
    ];
    expect(await render(['<%- characters[0].prompt %>'], bodies)).toEqual(['&lt;%- missing %&gt;']);
    bodies[1]!.prompt = '<%- characters[0].prompt %>';
    await expect(render(['<%- characters[0].prompt %>'], bodies)).rejects.toThrow('keeper -> hall -> keeper');
  });

  it('resolves generic lazy fields only on existing own records and never overwrites variables',async()=>{
    const body = {id:'custom',prompt:'<%- user.id %>',path:['state','session',0,'extra']};
    expect(await render(['<%- state.session[0].extra %>'],[body])).toEqual(['keeper']);
    for(const path of [['user','name'],['user','__proto__','x'],['constructor','x'],['state','session',-1,'extra'],['state','session',99,'extra'],['state','session','extra'],['user']]){
      await expect(render(['<%- user.name %>'],[{...body,path}])).rejects.toMatchObject({code:'INVALID_NARRATIVE_TEMPLATE'});
    }
  });

  it('restricts host access and keeps supplied data read-only', async () => {
    expect(await render(['<%- [typeof process, typeof require, typeof fetch].join("/") %>']))
      .toEqual(['undefined/undefined/undefined']);
    await expect(render(['<% state.session[0].value = 10; %>'])).rejects.toThrow('node-0');
    expect(data.state.session[0]?.value).toBe(3);
  });

  it('allows a queued candidate to stop independently of the active candidates', async () => {
    const controllers = Array.from({ length: 5 }, () => new AbortController());
    const checks = controllers.map(c => expect(render(['<% while (true) {} %>'], [], c.signal)).rejects.toThrow('RUN_STOPPED'));
    controllers[4]!.abort();
    await checks[4];
    controllers.slice(0, 4).forEach(c => c.abort());
    await Promise.all(checks);
  });

  it('interrupts an unbounded template, handles an explicit stop and can render again', async () => {
    await expect(render(['<% while (true) {} %>'])).rejects.toThrow('INVALID_NARRATIVE_TEMPLATE');
    const controller = new AbortController();
    const pending = render(['<% while (true) {} %>'], [], controller.signal);
    await new Promise(resolve => setImmediate(resolve));
    controller.abort();
    await expect(pending).rejects.toThrow('RUN_STOPPED');
    expect(await render(['<%- 3 * 4 %>'])).toEqual(['12']);
  });
});

it('isolates missing reads per interpolation or script and never evaluates skipped keys',async()=>{
  const issues:unknown[]=[];
  const nodes=[
    '前<%- providers["demo/vn"].key %>中<%= providers.x.zero %><%- providers.x.no %>后',
    '<% let i=0 %><%- providers.x.items[i++].name %><%- i %>',
    '<% if (providers.absent) { %><%- providers.notread.key %><% } %><%- providers.m?.value ?? "缺" %>',
    '丢弃<% for(const v of providers.m.items){ %><%- v %><% } %>',
    '继续',
  ].map((prompt,i)=>({id:String(i),prompt}));
  const output=await renderTemplates({nodes,data:{providers:{x:{zero:0,no:false,items:[]}}},bodies:[]},undefined,i=>issues.push(i));
  expect(output).toEqual(['前中0false后','1','缺','','继续']);
  expect(issues).toMatchObject([{nodeId:'0',variable:'providers["demo/vn"].key',column:6,line:1},
    {nodeId:'1',variable:'providers.x.items[0].name'},{nodeId:'3',variable:'providers.m.items'}]);
});
