import {ComponentScopes} from '../../src/stage-host/component-scopes';
import {frameCommands} from '../../src/stage-host/frame-commands';
import {StageBridge} from '../../src/stage-frame-protocol';

export function pluginDataBridge(sessionId: string | null) {
  const lifetime = new AbortController();
  const worldId = sessionId ? 'w' : null;
  const scopes = new ComponentScopes(worldId, lifetime.signal);
  const channel = new MessageChannel();
  const bridge = new StageBridge();
  bridge.connect(channel.port2);
  const receive = frameCommands(channel.port1, lifetime.signal, sessionId, worldId, undefined, undefined, scopes);
  channel.port1.onmessage = event => void receive(event.data);
  channel.port2.onmessage = event => bridge.receive(event.data);
  let pending: Promise<unknown> = Promise.resolve();
  function command<T>(method: string, input: object) {
    const result = bridge.command<T>(method, input);
    pending = result;
    return result;
  }
  return {command, scopes, async settle() { await pending.catch(() => {}); }, close() {
    lifetime.abort(); bridge.disconnect(); channel.port1.close();
  }};
}
