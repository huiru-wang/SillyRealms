import { parentPort, workerData, receiveMessageOnPort } from 'node:worker_threads';
import { posix } from 'node:path';
import { getQuickJS } from 'quickjs-emscripten';

const { main, sources, hook, input, execution, wake, deadline } = workerData;
const vm = (await getQuickJS()).newContext();
function evaluate(code, type = 'global') {
  const result = vm.evalCode(code, 'entry', { type });
  if (result.error) {
    try {
      throw Error(String(vm.dump(result.error)?.message ?? '插件执行失败'));
    } finally {
      result.error.dispose();
    }
  }
  return result.value;
}
try {
  vm.runtime.setMemoryLimit(32 * 1024 * 1024);
  vm.runtime.setMaxStackSize(512 * 1024);
  vm.runtime.setInterruptHandler(() => Date.now() >= deadline);
  vm.runtime.setModuleLoader(
    (name) => {
      if (!Object.hasOwn(sources, name)) throw Error('未知插件依赖 ' + name);
      return sources[name];
    },
    (base, name) => {
      if (!/^\.\.?\//.test(name)) throw Error('只允许包内相对导入');
      return posix.join(posix.dirname(base), name);
    },
  );
  evaluate(
    'import hooks from ' + JSON.stringify('./' + main) + '; globalThis.__hooks = hooks;',
    'module',
  ).dispose();
  let code;
  let rpcOpen = false;
  const close = vm.newFunction('close', () => {
    rpcOpen = false;
  });
  vm.setProp(vm.global, '__closeBridge', close);
  close.dispose();
  if (!hook) {
    code = `(() => {
      const hooks = globalThis.__hooks;
      if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) throw Error('无效的 Hook 入口');
      return Object.entries(hooks).map(([name, entry]) => {
        if (!['plugin:installed','context:afterRender','output.afterGenerate'].includes(name) || typeof entry?.handle !== 'function') throw Error('无效的 Hook ' + name);
        if (Object.keys(entry).some(k => k !== 'handle' && !(k === 'sources' && name === 'output.afterGenerate'))) throw Error('无效的 Hook 字段 ' + name);
        if (entry.sources === undefined) return {name};
        const sources = entry.sources;
        if (!Array.isArray(sources) || !sources.length || new Set(sources).size !== sources.length ||
            sources.some(kind => !['narrative','plugin'].includes(kind))) throw Error('无效的 Hook sources');
        return {name, sources};
      });
    })()`;
  } else {
    rpcOpen = true;
    const bridge = vm.newFunction('rpc', (op, args) => {
      if (!rpcOpen) throw Error('插件调用已结束');
      const request = vm.getString(args);
      if (Buffer.byteLength(request) > 256 * 1024) throw Error('插件请求过大');
      Atomics.store(wake, 0, 0);
      parentPort.postMessage({ op: vm.getString(op), args: JSON.parse(request) });
      Atomics.wait(wake, 0, 0, Math.max(0, deadline - Date.now()));
      const reply = receiveMessageOnPort(parentPort)?.message;
      if (!reply || reply.error) throw Error(reply?.error ?? '插件调用超时');
      return vm.newString(JSON.stringify(reply));
    });
    vm.setProp(vm.global, '__rpc', bridge);
    bridge.dispose();
    const literal = (value) => 'JSON.parse(' + JSON.stringify(JSON.stringify(value)) + ')';
    code = `(() => {
      const send = globalThis.__rpc;
      delete globalThis.__rpc;
      const rpc = op => async (...args) => JSON.parse(send(op, JSON.stringify(args, (_, value) => {
        if (value === undefined || typeof value === 'function' || typeof value === 'symbol' || (typeof value === 'number' && !Number.isFinite(value))) throw Error('无效的 JSON');
        return value;
      }))).value;
      const freeze = value => {
        if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
        return value;
      };
      const kv = {get:rpc('kv.get'), set:rpc('kv.set')};
      ${hook === 'plugin:installed'
        ? "return __hooks['plugin:installed'].handle(freeze({kv}));"
        : `return __hooks[${JSON.stringify(hook)}].handle(freeze(${literal(input)}), freeze(${literal(execution)}), freeze({
          kv, runData:{get:rpc('runData.get'), getRecord:rpc('runData.getRecord')${hook === 'output.afterGenerate' ? ",save:rpc('runData.save')" : ''}}, events:{emit:rpc('events.emit')}
        }));`}
    })()`;
  }
  evaluate(`((close) => {
    delete globalThis.__closeBridge;
    const accept = value => {
      close();
      ${hook === 'plugin:installed' ? "if (value !== undefined) throw Error('plugin:installed 的 Promise 必须返回 void');" : ''}
      ${hook === 'output.afterGenerate' ? 'value = undefined;' : ''}
      globalThis.__reply = value === undefined ? '{}' : JSON.stringify({value}, (_, item) => {
        if (item === undefined || typeof item === 'function' || typeof item === 'symbol' || (typeof item === 'number' && !Number.isFinite(item))) throw Error('插件结果包含无效 JSON');
        return item;
      });
    };
    const result = ${code};
    ${hook === 'plugin:installed' ? "if (!(result instanceof Promise)) throw Error('plugin:installed 必须返回 Promise<void>');" : ''}
    if (result && typeof result.then === 'function') Promise.resolve(result).then(accept).catch(e=>{close();globalThis.__failure=String(e)});
    else accept(result);
  })(globalThis.__closeBridge)`).dispose();
  const jobs = vm.runtime.executePendingJobs();
  if (jobs.error) {
    jobs.error.dispose();
    throw Error('插件任务失败');
  }
  const result = evaluate(
    "typeof __reply === 'string' ? __reply : (()=>{throw Error(globalThis.__failure || '插件 Promise 未完成')})()",
  );
  try {
    const json = vm.getString(result);
    if (Buffer.byteLength(json) > 1024 * 1024) throw Error('插件结果过大');
    parentPort.postMessage({ done: true, value: JSON.parse(json).value });
  } finally {
    result.dispose();
  }
} catch (error) {
  parentPort.postMessage({ error: String(error.message).slice(0, 500) });
} finally {
  vm.dispose();
}
