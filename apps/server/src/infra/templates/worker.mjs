import { parentPort } from 'node:worker_threads';
import { getQuickJS } from 'quickjs-emscripten';
import ejs from 'ejs';
import { dump } from 'js-yaml';
import { compileTemplate, maxOutputBytes } from './compiler.mjs';

const engine = await getQuickJS();
const bootstrap = `
  class MissingVariable extends Error {}
  const __interpolate = fn => {
    try { return fn(); } catch(e) { if (!(e instanceof MissingVariable)) throw e; }
  };
  const __read = (keys, guarded, line, column) => {
    let value=providers, path='providers', missingAt;
    for (const key of keys) {
      if (guarded && value==null) return undefined;
      const k=typeof key==='function'?key():key;
      path+=typeof k==='number'?'['+k+']':/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(k)?'.'+k:'['+JSON.stringify(k)+']';
      value=value?.[k];
      if(value===undefined) missingAt??=path;
    }
    if(missingAt && !guarded) {
      __report(path,missingAt,line,column);
      throw new MissingVariable('TEMPLATE_MISSING');
    }
    return value;
  };
  const __deepFreeze = value => {
    if (value && typeof value === 'object') {
      for (const d of Object.values(Object.getOwnPropertyDescriptors(value))) {
        if ('value' in d) __deepFreeze(d.value);
      }
      Object.freeze(value);
    }
    return value;
  };
  const escapeFn = ${ejs.escapeXML.toString()};
  let __line = 1, __output = '';
  const __append = value => {
    if (value != null) __output += value;
    if (__output.length > ${maxOutputBytes}) throw Error('模板输出过大');
  };
`;

function evaluate(vm, source, label) {
  const result = vm.evalCode(source, label, { type: 'global' });
  if (!result.error) return result.value;
  const error = result.error;
  try {
    const message = vm.typeof(error) === 'object' ? vm.getProp(error, 'message') : error.dup();
    try {
      const line = vm.getProp(vm.global, '__srLine');
      try {
        throw Error(label + ' line ' + (vm.typeof(line) === 'number' ? vm.getNumber(line) : 1)
          + ': ' + (vm.typeof(message) === 'string' ? vm.getString(message).slice(0, 500) : '模板执行失败'));
      } finally { line.dispose(); }
    } finally { message.dispose(); }
  } finally { error.dispose(); }
}

function installYaml(vm) {
  const dumpJson = vm.newFunction('dumpJson', json => {
    if (vm.typeof(json) !== 'string') throw TypeError('yaml() 需要可序列化的 JSON 值');
    const text = vm.getString(json);
    if (Buffer.byteLength(text) > maxOutputBytes) throw Error('yaml() 输入过大');
    const output = dump(JSON.parse(text), { lineWidth: -1, noRefs: true });
    if (Buffer.byteLength(output) > maxOutputBytes) throw Error('模板输出过大');
    return vm.newString(output);
  });
  try { vm.setProp(vm.global, '__dumpJson', dumpJson); } finally { dumpJson.dispose(); }
  // Stringify in the guest so selected material getters run in their own scope.
  evaluate(vm, `((dumpJson, stringify) => {
    delete globalThis.__dumpJson;
    globalThis.yaml = value => dumpJson(stringify(value));
  })(__dumpJson, JSON.stringify)`, 'EJS').dispose();
}

function renderJob({ nodes, data, bodies, scope }, issues) {
  let top;
  const deadline = Date.now() + 1500;
  let total = 0;
  const cached = new Map();
  let materialFailure;
  const reading = new Set();
  function renderBody(item) {
    if (reading.has(item.id)) throw Error('循环素材引用: ' + [...reading, item.id].join(' -> '));
    reading.add(item.id);
    try {
      const value = item.prompt.includes('<%') ? render([item])[0] : item.prompt;
      return value.replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    } finally { reading.delete(item.id); }
  }
  function render(segments) {
    const vm = engine.newContext();
    try {
      vm.runtime.setMemoryLimit(48 * 1024 * 1024);
      vm.runtime.setMaxStackSize(512 * 1024);
      vm.runtime.setInterruptHandler(() => Date.now() >= deadline);
      let segment;
      const report = vm.newFunction('report',(path,at,line,column)=>{
        issues.push({nodeId:top??segment,...(top && segment!==top?{bodyId:segment}:{}),
          variable:vm.getString(path),missingAt:vm.getString(at),line:vm.getNumber(line),column:vm.getNumber(column)});
      });
      try { vm.setProp(vm.global,'__report',report); } finally { report.dispose(); }
      evaluate(vm, bootstrap, 'EJS').dispose();
      // Install variables as JSON properties, never interpolate provider keys into code.
      const variables = vm.newString(JSON.stringify(data));
      try { vm.setProp(vm.global, '__variables', variables); } finally { variables.dispose(); }
      evaluate(vm, `const __data = JSON.parse(__variables);
        delete globalThis.__variables;
        for (const [key, value] of Object.entries(__data)) {
          if (key in globalThis) throw Error('Reserved template key');
          Object.defineProperty(globalThis, key, {value});
        }
        Object.defineProperty(globalThis,"__srLine",{get:()=>__line});`, 'EJS').dispose();
      installYaml(vm);
      if (bodies.length) {
        const getBody = vm.newFunction('material', key => {
          const index = vm.getNumber(key);
          const item = bodies[index];
          if (!item) throw Error('无效素材');
          try {
            if (!cached.has(index)) {
              cached.set(index, renderBody(item));
            }
            return vm.newString(cached.get(index));
          } catch (error) { materialFailure = error; throw error; }
        });
        try { vm.setProp(vm.global, '__material', getBody); } finally { getBody.dispose(); }
        const slots = vm.newString(JSON.stringify(bodies.map(({path}) => path)));
        try { vm.setProp(vm.global, '__slots', slots); } finally { slots.dispose(); }
        evaluate(vm, `((get, slots) => {
          delete globalThis.__material;
          delete globalThis.__slots;
          slots.forEach((path, i) => {
            let parent = __data;
            for (const key of path.slice(0, -1)) {
              const descriptor = Object.getOwnPropertyDescriptor(parent, key);
              if (!descriptor || !descriptor.value || typeof descriptor.value !== 'object')
                throw Error('Invalid template path');
              parent = descriptor.value;
            }
            const key = path[path.length - 1];
            if (Array.isArray(parent) || Object.hasOwn(parent, key)) throw Error('Invalid template field');
            Object.defineProperty(parent, key, {enumerable:true, get: () => get(i)});
          });
        })(__material, JSON.parse(__slots))`, 'EJS').dispose();
      }
      evaluate(vm, '__deepFreeze(__data);', 'EJS').dispose();
      return segments.map(({ id, prompt }) => {
        if (Date.now() >= deadline) throw Error(id + ': 模板执行超时');
        segment=id;
        if(!reading.size) top=id;
        let code;
        try { code = compileTemplate(prompt); } catch (error) { throw Error(id + ': ' + error.message); }
        let value;
        const count=issues.length;
        try { value = evaluate(vm, '"use strict"; __line = 1; __output = "";\n' + code + '\n;__output', id); }
        catch (error) { if (issues.length>count && error.message.endsWith(': TEMPLATE_MISSING')) return ''; throw error; }
        try {
          if (materialFailure) throw materialFailure;
          if (vm.typeof(value) !== 'string') throw Error(id + ': 无效模板输出');
          const text = vm.getString(value);
          total += Buffer.byteLength(text);
          if (total > maxOutputBytes) throw Error(id + ': 模板输出过大');
          return text;
        } finally { value.dispose(); }
      });
    } catch (error) { throw materialFailure ?? error; } finally { vm.dispose(); }
  }
  if (scope === 'material') {
    const output = nodes.map(renderBody);
    if (output.reduce((sum, text) => sum + Buffer.byteLength(text), 0) > maxOutputBytes) throw Error('模板输出过大');
    return output;
  }
  if (scope === 'isolated') return nodes.map(node => render([node])[0]);
  return render(nodes);
}
parentPort.on('message', job => {
  const issues=[];
  try { parentPort.postMessage({ output: renderJob(job,issues), issues }); }
  catch (error) { parentPort.postMessage({ error: String(error.message).slice(0, 1000) }); }
});
