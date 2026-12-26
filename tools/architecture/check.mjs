import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { ignored, isTest, modules, sqliteRoot, tables } from './modules.mjs';

const code = /\.[mc]?[jt]sx?$/;
const json = file => JSON.parse(readFileSync(file,'utf8'));
const inside = (root,file) => file===root || file.startsWith(root+'/');

function* sources(dir,root=dir) {
  for (const entry of readdirSync(dir,{withFileTypes:true})) {
    if (ignored.includes(entry.name)) continue;
    const file = join(dir,entry.name);
    if (/^apps\/android\/(?:app\/)?(?:build|\.cxx|\.gradle|\.kotlin)$/.test(relative(root,file))) continue;
    if (entry.isDirectory()) yield* sources(file,root);
    else if (entry.isSymbolicLink() || code.test(file) || /^(package|tsconfig(\..+)?)\.json$/.test(entry.name)) yield file;
  }
}

function references(file,visit) {
  function scan(node) {
    const emit = (arg,kind) => {
      const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line+1;
      visit(arg && ts.isStringLiteralLike(arg) ? arg.text : undefined, kind, line);
    };
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const clause = node.importClause;
      const list = clause?.namedBindings ?? node.exportClause;
      const types = node.isTypeOnly || clause?.isTypeOnly ||
        (!clause?.name && list?.elements?.length && list.elements.every(x=>x.isTypeOnly));
      if (ts.isExportDeclaration(node) && !node.exportClause) emit(node.moduleSpecifier,'star');
      if (node.moduleSpecifier) emit(node.moduleSpecifier, types ? 'type' : 'value');
    } else if (ts.isImportTypeNode(node)) emit(node.argument.literal,'type');
    else if (ts.isExternalModuleReference(node)) emit(node.expression,'value');
    else if (ts.isCallExpression(node) && (node.expression.kind===ts.SyntaxKind.ImportKeyword ||
        ts.isIdentifier(node.expression) && node.expression.text==='require')) emit(node.arguments[0],'value');
    else if (ts.isNewExpression(node) && /(^|\.)Worker$/.test(node.expression.getText(file))) {
      const arg=node.arguments?.[0];
      emit(arg && ts.isNewExpression(arg) && arg.expression.getText(file)==='URL' ? arg.arguments?.[0] : arg,'worker');
    }
    ts.forEachChild(node,scan);
  }
  scan(file);
}

// DFS tracks the actual edges, so diagnostics show both the cycle and its origin.
function cycles(edges, key, report) {
  const graph=new Map(), done=new Set(), active=new Map(), stack=[];
  for(const edge of edges) {
    const from=key(edge.from);
    if(!graph.has(from)) graph.set(from,[]);
    graph.get(from).push(edge);
  }
  function walk(id) {
    if(active.has(id)) {
      const cycle=stack.slice(active.get(id));
      report(cycle[0], 'cycle', cycle.map(e=>e.from+':'+e.line+' '+e.kind+' → '+e.to).join(' | '));
      return;
    }
    if(done.has(id)) return;
    active.set(id,stack.length);
    for(const edge of graph.get(id)??[]) {
      stack.push(edge);
      walk(key(edge.to));
      stack.pop();
    }
    active.delete(id);
    done.add(id);
  }
  for(const id of graph.keys()) walk(id);
}

export function check(directory,rules=modules) {
  const root=realpathSync(directory), errors=[], edges=[], owners=new Map(), packages=new Map();
  const report=({from,line=1},reason,target) => errors.push({from,line,reason,target});
  const base={module:ts.ModuleKind.NodeNext,moduleResolution:ts.ModuleResolutionKind.NodeNext,allowJs:true};
  const pkgRoot = path => path.match(/^(?:apps|packages)\/[^/]+/)?.[0] ?? '';
  function packageAt(folder) {
    if(packages.has(folder)) return packages.get(folder);
    const dir=join(root,folder);
    const manifest=join(dir,'package.json');
    const pkg=existsSync(manifest)?json(manifest):{};
    const config=join(dir,'tsconfig.json');
    let options=base;
    if(existsSync(config)) {
      const cfg=ts.readConfigFile(config,ts.sys.readFile);
      if(cfg.error) throw Error('Invalid '+config);
      options=ts.parseJsonConfigFileContent(cfg.config,ts.sys,dir,base,config).options;
    }
    const value={pkg,options};
    packages.set(folder,value);
    return value;
  }
  for(const file of sources(root)) {
    const from=relative(root,file), actual=realpathSync(file);
    if(file!==actual) {report({from},'symlink',actual);continue;}
    if (!code.test(file)) {
      const cfg = ts.readConfigFile(file,ts.sys.readFile);
      if (cfg.error) throw Error('Invalid '+file);
      const {scripts, dependencies, devDependencies, references, compilerOptions, extends:parents}=cfg.config;
      const validate = path => {
        const resolved=resolve(dirname(file),path);
        if(!inside(root,resolved) || (existsSync(resolved) && !inside(root,realpathSync(resolved))))
          report({from},'outside',resolved);
      };
      for(const path of [parents??[],...(references??[]).map(r=>r.path),...Object.values(compilerOptions?.paths??{})].flat()) validate(path);
      for(const script of Object.values(scripts??{}))
        for(const token of script.split(/[\s'"]+/)) if(token.startsWith('/')||token.includes('../')) validate(token);
      for(const [name,version] of Object.entries({...dependencies,...devDependencies}))
        if(/^(file:|link:|\.\.?\/|\/)/.test(version) || (name.startsWith('@sillyrealms/') && version!=='workspace:*'))
          report({from},'dependency',name);
      continue;
    }
    const hits=rules.filter(r=>inside(r.path,from));
    if(hits.length!==1) {report({from},hits.length?'ambiguous':'unknown',from); continue;}
    const owner=hits[0];
    owners.set(from,{...owner,name:owner.name??owner.path.split('/').at(-1)});
  }
  for(const [from,owner] of owners) {
    const file=join(root,from);
    const folder=pkgRoot(from), {pkg,options}=packageAt(folder);
    const source=ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true);
    function sql(node) {
      if(ts.isStringLiteralLike(node)||ts.isTemplateHead(node)||ts.isTemplateMiddleOrTemplateTail(node)) {
        for(const match of node.text.matchAll(/\b(?:from|join|update|into|table(?:\s+if\s+not\s+exists)?)\s+[`"\[]?(\w+)/gi)) {
          const table=match[1].toLowerCase();
          const path=Object.keys(tables).find(path=>tables[path].includes(table));
          const fixture=from==='apps/server/src/platform/threads/testing/database.ts' && table==='sessions';
          if(!fixture && path && !inside(path,from) && !(isTest(from)&&inside(owner.path,path)))
            report({from,line:source.getLineAndCharacterOfPosition(node.getStart(source)).line+1},'table',table);
        }
      }
      ts.forEachChild(node,sql);
    }
    if(from.startsWith('apps/server/src/')) sql(source);
    for(const {fileName,pos} of source.referencedFiles) {
      const target=resolve(dirname(file),fileName);
      if(owners.get(relative(root,target))?.name!==owner.name) report({from,line:source.getLineAndCharacterOfPosition(pos).line+1},'reference',target);
      else edges.push({from,line:source.getLineAndCharacterOfPosition(pos).line+1,to:relative(root,target),kind:'type'});
    }
    references(source,(spec,kind,line)=>{
      const origin={from,line};
      const fail=(reason,target=spec??'<dynamic>')=>report(origin,reason,target);
      if(!spec) return fail('dynamic');
      if(kind==='star') return fail('star');
      if(isBuiltin(spec)) {
        if(['node:sqlite','sqlite'].includes(spec) && !inside(sqliteRoot,from)) fail('sqlite');
        return;
      }
      // Resolve Vite styles as local assets with the same owner and public entry checks as source.
      if(from.startsWith('apps/web/src/') && /^\.{1,2}\/[^?#]+\.css(?:\?inline)?$/.test(spec)){
        const asset=resolve(dirname(file),spec.split('?')[0]);
        if(!existsSync(asset))return fail('unresolved');
        const to=relative(root,realpathSync(asset));
        if(!inside('apps/web/src',to)||!to.endsWith('.css'))return fail('outside',to);
        const hits=rules.filter(r=>inside(r.path,to));
        if(hits.length!==1)return fail('unknown',to);
        const dest=hits[0],name=dest.name??dest.path.split('/').at(-1);
        if(owner.name!==name && !owner.imports[name]?.includes(relative(dest.path,to)))fail('boundary',to);
        return;
      }
      const result=ts.resolveModuleName(spec,file,options,ts.sys,undefined,undefined,ts.ModuleKind.ESNext).resolvedModule;
      if(!result) return fail('unresolved');
      const actual=realpathSync(result.resolvedFileName);
      if(!inside(root,actual)) return fail('outside',actual);
      const to=relative(root,actual);
      const dependency=spec.match(/^(@[^/]+\/[^/]+|[^./@][^/]*)/)?.[1];
      const dev=isTest(from)||!folder;
      const declared = dependency && (pkg.dependencies?.[dependency] ?? (dev && pkg.devDependencies?.[dependency]));
      if(to.split('/').includes('node_modules')) {
        if(!declared || !result.isExternalLibraryImport) fail('undeclared',to);
        return;
      }
      const dest=owners.get(to);
      if(!dest) return fail('unknown',to);
      if(!isTest(from) && isTest(to)) return fail('testing',to);
      if(kind==='worker' && dest.name!==owner.name) return fail('worker',to);
      if(folder!==pkgRoot(to)) {
        const target=packageAt(pkgRoot(to)).pkg;
        if(dependency!==target.name || !declared?.startsWith('workspace:') || !target.exports || !result.isExternalLibraryImport)
          return fail('package',to);
      }
      edges.push({...origin,to,kind});
      if(owner.name===dest.name) return;
      const entry=relative(dest.path,to).replace(code,'');
      const allowed=[...(owner.imports[dest.name]??[]),...(isTest(from)?owner.testImports?.[dest.name]??[]:[])];
      if(!allowed.includes(entry) && !(kind==='type' && allowed.includes('type:'+entry)))
        fail('boundary',to);
    });
  }
  const name=file=>owners.get(file).name;
  cycles(edges.filter(e=>name(e.from)!==name(e.to)),name,report);
  cycles(edges.filter(e=>e.kind!=='type' && name(e.from)===name(e.to)),file=>file,report);
  return errors;
}

if(import.meta.main) {
  const errors=check(resolve(import.meta.dirname,'../..'));
  for(const e of errors) console.error(e.from+':'+e.line,e.reason,e.target);
  if(errors.length) process.exitCode=1;
}
