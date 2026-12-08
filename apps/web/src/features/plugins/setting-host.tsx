import {randomId} from '../../random-id';
import {listenForFrame} from '../../frame/isolated-frame-channel';
import { ErrorNotice, Loading } from '../../app/ui';
import { readAppearance } from '../../styles/theme-colors';
import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { worldComponentURL } from '../../stage-url';
import { api } from '../../api';
import { useNotify } from '../../components/ui/Notifications';
import type { ComponentSource } from '@sillyrealms/ui-compiler';
import type { PluginItem } from './catalog';

export function PluginSetting({ plugin }: { plugin: PluginItem }) {
  const { t } = useTranslation('common');
  const [mounted, setMounted] = useState(false);
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(80);
  const notify = useNotify();
  const [source, setSource] = useState('');
  const [error, setError] = useState<unknown>();
  const [attempt, retry] = useState(0);
  const loaded = useRef<((frame: HTMLIFrameElement) => void) | undefined>(undefined);
  useEffect(() => {
    setMounted(false);
    setHeight(80);
    setSource('');
    setError(undefined);
    const controller = new AbortController(),
      signal = controller.signal;
    const base = 'v1/plugins/' + plugin.id;
    function fail(reason: unknown) {
      if (signal.aborted) return;
      controller.abort();
      clearTimeout(timer);
      setError(reason);
    }
    const timer = setTimeout(() => fail('errors:loadFailed'), 20000);
    const nonce = randomId();
    async function connect() {
      const [config, { items }, compiler] = await Promise.all([
        api('v1/runtime/config', { signal }),
        api<{ items: ComponentSource[] }>(base + '/setting', { signal }),
        import('@sillyrealms/ui-compiler'),
      ]);
      const modules = await compiler.compileComponents(items);
      signal.throwIfAborted();
      if (Object.keys(modules.errors).length) throw Error(Object.values(modules.errors)[0]);
      const url = worldComponentURL(config, location.origin, nonce);
      url.searchParams.set('surface', 'plugin-setting');
      function connectPort(port: MessagePort) {
        port.onmessage = async ({ data }) => {
          if (signal.aborted || !data || typeof data !== 'object') return;
          if (data.type === 'mounted') {
            setMounted(true);
            clearTimeout(timer);
            return;
          }
          if (data.type === 'error') {
            fail(new Error(String(data.message)));
            return;
          }
          if (data.type === 'resize') {
            if (Number.isFinite(data.height)) setHeight(Math.max(40, Math.min(800, data.height)));
            return;
          }
          try {
            if (typeof data.key !== 'string' || !data.key || data.key.length > 256)
              throw Error('插件配置键无效');
            let result;
            if (data.type === 'kv.get')
              result = await api(base + '/kv?' + new URLSearchParams({ key: data.key }), { signal });
            else if (data.type === 'kv.list')
              result = await api(base + '/kv?' + new URLSearchParams({pattern: data.key}), {signal});
            else if (data.type === 'kv.set')
              result = await api(base + '/kv', {
                method: 'PUT',
                body: JSON.stringify({ key: data.key, value: data.value }),
                signal,
              });
            else throw Error('未知的插件配置操作');
            port.postMessage({ id: data.id, ...result });
          } catch (error) {
            if (!signal.aborted) {
              notify({ error });
              port.postMessage({ id: data.id, error: true });
            }
          }
        };
        port.postMessage({
          type: 'init', modules, appearance: readAppearance(), entry: plugin.ui?.setting?.split('/').pop()?.replace(/\.tsx$/, ''),
        });
        document.addEventListener('sr:appearance-changed', () => {
          port.postMessage({ type: 'appearance', appearance: readAppearance() });
        }, { signal });
      }
      loaded.current = listenForFrame({
        surface: 'plugin-setting', url, source: () => ref.current?.contentWindow,
        signal, onConnect: connectPort, onNavigate: () => fail('errors:loadFailed'),
      });
      setSource(url.href);
    }
    void connect().catch(fail);
    return () => {
      controller.abort();
      clearTimeout(timer);
      loaded.current = undefined;
    };
  }, [plugin.id, plugin.version, plugin.ui?.setting, notify, attempt]);
  if (error) return <ErrorNotice message={error} onRetry={() => retry(n => n + 1)} />;
  return <>
    {!mounted && <Loading/>}
    {source && <iframe key={source} src={source} ref={ref} title={t('pluginSettings')}
      onLoad={event => loaded.current?.(event.currentTarget)} sandbox="allow-scripts allow-same-origin"
      style={{ height: mounted ? height : 0, visibility: mounted ? 'visible' : 'hidden' }}/>}
  </>;
}
