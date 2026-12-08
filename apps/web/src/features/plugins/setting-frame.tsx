import './setting-frame.css';
import { applyAppearance } from '../../styles/theme-colors';
import {offerFramePort} from '../../frame/isolated-frame-channel';
import React, {useEffect} from 'react';
import { createRoot } from 'react-dom/client';
import * as jsx from 'react/jsx-runtime';
import { createModuleLoader } from '../../../../../packages/sr-ui-compiler/src/loader';
import { stageHostOrigin } from '../../stage-frame-protocol';
import { localOrigin } from '../../local-origin';
import { createPluginKV } from '../../../../../packages/sr-sdk/src/stage/plugin-kv';
import type { PluginView, Value } from '@sillyrealms/sdk';

const policy = document.createElement('meta');
policy.httpEquiv = 'Content-Security-Policy';
policy.content =
  "connect-src 'none'; img-src data:; media-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'";
document.head.append(policy);
const host = stageHostOrigin(
  location.search,
  location.origin,
  import.meta.env.VITE_WEB_ORIGIN ?? localOrigin(location.origin, 5176),
);
function Mounted({port, children}: {port: MessagePort; children: React.ReactNode}) {
  useEffect(() => { port.postMessage({type: 'mounted'}); }, [port]);
  return children;
}

offerFramePort('plugin-setting', host, location.hash.slice(1), port => {
  let id = 0;
  const pending = new Map<number, { resolve: (v: object) => void; reject: () => void }>();
  function rpc<T extends object>(type: string, key: string, value?: Value): Promise<T> {
    return new Promise((resolve, reject) => {
      const sequence = ++id;
      pending.set(sequence, { resolve: result => resolve(result as T), reject });
      port.postMessage({ type, key, value, id: sequence });
    });
  }
  const kv = createPluginKV({
    get: async key => (await rpc<{value?: Value}>('kv.get', key)).value,
    list: pattern => rpc('kv.list', pattern),
    set: async (key, value) => { await rpc('kv.set', key, value); },
  });
  const plugin: PluginView = {kv, runData: {getRecord: async () => { throw Error('SESSION_UNAVAILABLE'); }}};
  const report = (message: string) => port.postMessage({ type: 'error', message });
  let initialized = false;
  let observer: ResizeObserver | undefined;
  port.onmessage = ({data}) => {
    if (data?.type === 'appearance') {
      if (initialized) applyAppearance(data.appearance);
      return;
    }
    if (data?.type !== 'init') {
      const request = pending.get(data?.id);
      if (!request) return;
      pending.delete(data.id);
      if (data.error) request.reject();
      else request.resolve(data);
      return;
    }
    if (initialized) return;
    initialized = true;
    try {
      if (!applyAppearance(data.appearance)) throw Error('errors:loadFailed');
      const modules = data.modules;
      const load = createModuleLoader(
        modules.code,
        modules.errors,
        {
          react: React,
          'react/jsx-runtime': jsx,
          // Installed settings compiled against the previous SDK still import usePluginState.
          '@sillyrealms/sdk': { useSRPlugin: () => plugin, usePluginKV: kv.use, usePluginState: kv.use },
        },
        (source, module, require) =>
          new Function('module', 'exports', 'require', 'React', source)(module, module.exports, require, React),
      );
      const Setting = load(data.entry);
      const el = document.getElementById('root')!;
      el.setAttribute('data-sr-theme-surface', '');
      createRoot(el, { onUncaughtError: (error) => report(String(error)) }).render(<Mounted port={port}><Setting /></Mounted>);
      observer = new ResizeObserver(() =>
        port.postMessage({ type: 'resize', height: Math.ceil(el.getBoundingClientRect().height) }),
      );
      observer.observe(el);
    } catch (error) {
      report(String(error));
    }
  };
  window.addEventListener('pagehide', () => {
    observer?.disconnect();
    for (const request of pending.values()) request.reject();
    pending.clear();
  }, {once: true});
});
