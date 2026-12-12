import { isStageImport } from './stage-package.ts';

/** The evaluator is supplied only by the sandboxed iframe, never by the Host. */
export function createModuleLoader(
  code:Record<string,string>, errors:Record<string,string>, externals:Record<string,unknown>,
  evaluate:(source:string,module:{exports:any},require:(name:string)=>unknown)=>void,
  pluginBindings?: { owners: Readonly<Record<string, string>>; sdkForPlugin: (pluginId: string) => unknown; sdkForComponent?: (sdk:unknown, id:string) => unknown; importedComponent?:(id:string)=>unknown },
  worldNpmBundle?: string,
) {
  const modules=new Map<string,unknown>(),active=new Set<string>(),failures=new Map<string,Error>();
  const pluginSdks = new Map<string, unknown>();
  let npm: Map<string, object> | undefined;
  function worldDependency(name: string) {
    if (!npm) {
      const bundle = {exports: {} as {default?: Map<string, object>}};
      evaluate(worldNpmBundle!, bundle, dependency => {
        if (Object.hasOwn(externals, dependency)) return externals[dependency];
        throw Error('舞台依赖包引用了未知模块：' + dependency);
      });
      if (!(bundle.exports.default instanceof Map)) throw Error('无效的舞台 npm 依赖包');
      npm = bundle.exports.default;
    }
    const namespace = npm.get(name);
    if (!namespace) throw Error('舞台依赖包中没有模块：' + name);
    // esbuild's CJS importer must see the bundled ES namespace, including its original default.
    if (!Object.hasOwn(namespace, '__esModule')) Object.defineProperty(namespace, '__esModule', {value:true});
    return namespace;
  }
  function load(id:string):any {
    if(modules.has(id))return modules.get(id);
    if(failures.has(id))throw failures.get(id);
    if(active.has(id))throw Error('组件循环依赖：'+id);
    if(Object.hasOwn(errors,id))throw Error(id+'：'+errors[id]);
    if(!Object.hasOwn(code,id))throw Error('组件不存在：'+id);
    active.add(id);
    try {
      const module={exports:{} as any};
      evaluate(code[id]!,module,name=>{
        if (name === '@sillyrealms/sdk' && pluginBindings) {
          let sdk = externals[name];
          if (Object.hasOwn(pluginBindings.owners,id)) {
            const owner = pluginBindings.owners[id]!;
            if (!pluginSdks.has(owner)) pluginSdks.set(owner,pluginBindings.sdkForPlugin(owner));
            sdk = pluginSdks.get(owner);
          }
          return pluginBindings.sdkForComponent ? pluginBindings.sdkForComponent(sdk,id) : sdk;
        }
        if(Object.hasOwn(externals,name))return externals[name];
        const prefix = id.slice(0, id.lastIndexOf('/') + 1);
        if(name.startsWith('./') && !name.slice(2).includes('/'))return {default:load(prefix + name.slice(2)),__esModule:true};
        if(isStageImport(name))return {default:pluginBindings?.importedComponent?.(name) ?? load(name),__esModule:true};
        if (worldNpmBundle && !Object.hasOwn(pluginBindings?.owners ?? {}, id)) return worldDependency(name);
        throw Error('禁止的依赖：'+name);
      });
      const value=module.exports.default;
      const exotic=value&&typeof value==='object'&&[Symbol.for('react.memo'),Symbol.for('react.forward_ref')].includes(value.$$typeof);
      if(typeof value!=='function'&&!exotic)throw Error('默认导出必须是 React 组件：'+id);
      modules.set(id,value);return value;
    }catch(error){const failure=error instanceof Error?error:Error('组件加载失败：'+id);failures.set(id,failure);throw failure;}
    finally {active.delete(id);}
  }
  return load;
}
