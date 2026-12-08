import {isStageImport} from './stage-package.ts';
import {parse} from '@babel/parser';
export type ComponentSource={id:string;component:string};
export const externalModules=new Set(['react','react-dom/client','react/jsx-runtime','@sillyrealms/sdk']);

export function npmSpecifier(name: string): string | undefined {
  const specifier = name.startsWith('npm:') ? name.slice(4) : name;
  if (externalModules.has(specifier) || isStageImport(specifier)) return;
  if (!/^(?:@[a-z0-9~][a-z0-9._~-]*\/)?[a-z0-9~][a-z0-9._~-]*(?:\/[\w@.+~-]+)*$/i.test(specifier)
    || specifier.split('/').some(part => part === '.' || part === '..')
    || specifier === 'sillyrealms/stage-components' || specifier.startsWith('@sillyrealms/sdk/') || specifier.startsWith('sillyrealms/stage-components/')) return;
  return specifier;
}

export function inspectModule(source:string, ids:ReadonlySet<string>=new Set(), npm?:Set<string>):string[] {
  const ast=parse(source,{sourceType:'module',plugins:['typescript','jsx']});
  const dependencies:string[]=[];
  let hasDefault=false;
  for(const node of ast.program.body){
    if(node.type==='ExportDefaultDeclaration')hasDefault=true;
    if(node.type==='ExportAllDeclaration'||node.type==='ExportNamedDeclaration'&&node.source)throw Error('不支持转发导出');
    if(node.type==='ImportDeclaration'){
      const name=node.source.value;
      if(name==='@sillyrealms/sdk') {
        for(const specifier of node.specifiers) {
          if(specifier.type==='ImportSpecifier' && specifier.imported.type==='Identifier' &&
            ['useSRJumpToLatest','useSRComposerButtons','usePluginState','usePluginKV'].includes(specifier.imported.name))
            throw Error(specifier.imported.name+' 已移除，请改用舞台扩展或内置 WorldStory');
        }
      }
      if(externalModules.has(name))continue;
      if (npm && !isStageImport(name) && npmSpecifier(name)) {
        if (node.importKind !== 'type' && !(node.specifiers.length && node.specifiers.every(s => s.type === 'ImportSpecifier' && s.importKind === 'type'))) npm.add(name);
        continue;
      }
      if(!isStageImport(name) && (!name.startsWith('./')||name.slice(2).includes('/')||!ids.has(name.slice(2))))throw Error('不支持的依赖：'+name);
      if(node.specifiers.length!==1||node.specifiers[0]?.type!=='ImportDefaultSpecifier')throw Error('内部组件只支持默认导入：'+name);
      dependencies.push(isStageImport(name) ? name : name.slice(2));
    }
  }
  if(!hasDefault)throw Error('组件必须默认导出');
  const walk=(value:unknown):void=>{
    if(!value||typeof value!=='object')return;
    const node=value as Record<string,unknown>;
    const callee=node.callee as {type?:string;name?:string}|undefined;
    if(node.type==='ImportExpression'||node.type==='CallExpression'&&callee?.type==='Import')throw Error('不支持动态 import');
    if(node.type==='CallExpression'&&callee?.type==='Identifier'&&callee.name==='require')throw Error('不支持 require');
    for(const child of Object.values(node)){if(Array.isArray(child))child.forEach(walk);else if(child&&typeof child==='object')walk(child);}
  };
  walk(ast.program);
  return dependencies;
}

export function moduleGraph(sources:ComponentSource[], npm?:Set<string>) {
  const ids=new Set(sources.map(item=>item.id));
  if(ids.size!==sources.length)throw Error('组件 ID 重复');
  const graph=new Map(sources.map(item=>[item.id,inspectModule(item.component,ids,npm)]));
  const complete=new Set<string>(),active=new Set<string>();
  function visit(id:string){
    if(active.has(id))throw Error('组件循环依赖：'+id);
    if(complete.has(id))return;
    active.add(id);for(const dependency of graph.get(id)??[])visit(dependency);
    active.delete(id);complete.add(id);
  }
  for(const id of ids)visit(id);
  return graph;
}

/** Rewrite declared package-local files to flat private IDs understood by the isolated compiler. */
export function pluginComponents(
  entries: readonly {id:string;path:string}[], read: (path: string)=>string,
) {
  const sources = new Map<string,string>();
  const ids = new Map<string,string>();
  for (const {path,id:name} of entries) {
    if (ids.has(path) || !/^[A-Za-z][\w]*$/.test(name) || [...ids.values()].includes(name)) throw Error('无效或重复的组件名：'+name);
    ids.set(path,name);
  }
  const visiting = new Set<string>();
  function visit(path:string) {
    if (visiting.has(path)) throw Error('组件循环依赖：'+path);
    if (sources.has(path)) return;
    visiting.add(path);
    let source = read(path);
    const ast = parse(source,{sourceType:'module',plugins:['typescript','jsx']});
    for (const node of [...ast.program.body].reverse()) {
      if (node.type !== 'ImportDeclaration') continue;
      const dependency = node.source.value;
      if (!dependency.startsWith('.')) continue;
      const parts = path.split('/').slice(0,-1);
      for (const part of node.source.value.split('/')) {
        if (part==='.') continue;
        if (part==='..') { if (!parts.length) throw Error('组件依赖越界：'+path); parts.pop(); }
        else { if (!/^[\w.-]+$/.test(part)) throw Error('无效组件路径'); parts.push(part); }
      }
      const relative = parts.join('/');
      if (relative.endsWith('.json')) {
        const [binding] = node.specifiers;
        if (node.specifiers.length !== 1 || binding?.type !== 'ImportDefaultSpecifier') throw Error('JSON 文件只支持默认导入');
        const json = JSON.stringify(JSON.parse(read(relative)));
        const declaration = 'const ' + binding.local.name + ' = JSON.parse(' + JSON.stringify(json) + ');';
        source = source.slice(0,node.start!) + declaration + source.slice(node.end!);
        continue;
      }
      const target = relative.endsWith('.tsx') || relative.endsWith('.js') ? relative : relative + '.tsx';
      if (!ids.has(target)) ids.set(target,'$private'+ids.size);
      visit(target);
      source = source.slice(0,node.source.start!) + JSON.stringify('./'+ids.get(target)) + source.slice(node.source.end!);
    }
    sources.set(path,source);
    visiting.delete(path);
  }
  for (const entry of entries) visit(entry.path);
  const result=Array.from(sources,([path, component])=>({id:ids.get(path)!,component}));
  moduleGraph(result);
  return result;
}

export async function compileGraph(sources:ComponentSource[],entries:readonly string[]|undefined,worldStage:boolean,transform:(source:string)=>Promise<string>) {
  const ids = new Set(sources.map(item => item.id));
  if (ids.size !== sources.length) throw Error('组件 ID 重复');
  const code:Record<string,string> = Object.create(null), errors:Record<string,string> = Object.create(null);
  const graph:Record<string,string[]>=Object.create(null);
  const imports = new Set<string>();
  const npmUsers:string[] = [];
  const byId = new Map(sources.map(item => [item.id,item]));
  const active = new Set<string>();
  async function visit(id:string) {
    if (active.has(id)) throw Error('组件循环依赖：'+[...active,id].join(' → '));
    if (Object.hasOwn(code,id) || Object.hasOwn(errors,id)) return;
    const item = byId.get(id);
    if (!item) { errors[id] = '组件不存在：'+id; return; }
    active.add(id);
    try {
      const npm = worldStage ? new Set<string>() : undefined;
      const dependencies = inspectModule(item.component,ids,npm);
      graph[id]=dependencies;
      for (const dependency of dependencies) {
        if (isStageImport(dependency)) imports.add(dependency);
        else await visit(dependency);
      }
      code[item.id] = await transform(item.component);
      if (npm?.size) npmUsers.push(item.id);
    } catch (error) {
      errors[item.id] = error instanceof Error ? error.message : '组件编译失败';
    } finally { active.delete(id); }
  }
  for (const entry of entries ?? ids) await visit(entry);
  return {code, errors, dependencies:graph, imports: [...imports], ...(npmUsers.length ? { npmUsers } : {})};
}
