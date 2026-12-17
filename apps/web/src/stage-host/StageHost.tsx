import {useCallback, useState} from 'react';
import type {ComponentScopes} from './component-scopes';
import type {FrameRoot} from '../frame/frame-contract';
import {ComponentFrame} from '../frame/ComponentFrame';
import type {SessionChannel} from '../transport/session-events';
import type {WorldInfo} from '../../../../packages/sr-sdk/src/stage/context';
import type {StageWorld} from '../features/worlds/stage-world';
import {useNotify} from '../components/ui/Notifications';
import {notifySessionCommandError} from '../features/sessions/session-error-notices';
import {ComposerModelSelect} from './ComposerModelSelect';
import type {SessionDetails} from '../features/sessions/session-details';
import type {Deployment} from '../features/sessions/client';
import type {Session} from '../features/sessions/types';
import {VoiceControl} from './VoiceControl';
import styles from '../features/sessions/Sessions.module.css';

export type StageRender = {
  world: WorldInfo;
  modules: import('../features/worlds/stage-package').StagePackage;
  main: string;
  imports:string[];
  catalogRevision:number;
  componentScopes?: Record<string,string>;
  rescue?: boolean;
  rules: StageWorld['rules'];
  assetBaseUrl: string | null;
  debug: boolean;
};
type Props = {
  ready: boolean;
  deployment: Deployment;
  details: SessionDetails;
  render: StageRender;
  channel: SessionChannel;
  session: Session;
  modelDisabled:boolean;
  onBusy:(busy:boolean)=>void;
  onSessionSaved:(session:Session)=>void;
  fontSize: number;
  onReadyChange: (ready: boolean) => void;
  onFailure: (error: string) => void;
};
export function StageHost(props: Props) {
  const notify = useNotify();
  const [voicePort,setVoicePort] = useState<MessagePort|null>(null);
  const deployment = useCallback(async () => props.deployment,[props.deployment]);
  const prepare = useCallback(async () => ({
    kind:'stage' as const, render:props.render, connected:props.channel.connected,
    runtimeConfig:props.details.current,
  }),[props.render,props.channel,props.details]);
  function connect(port: MessagePort, signal: AbortSignal, scopes: ComponentScopes, initial: FrameRoot) {
    setVoicePort(port);
    let refresh:AbortController | undefined;
    let catalogRevision=props.render.catalogRevision;
    let instances = JSON.stringify(props.render.modules.instances ?? {});
    async function refreshPlugins() {
      if (signal.aborted || props.render.rescue || catalogRevision===props.channel.catalogRevision) return;
      const revision=props.channel.catalogRevision;
      refresh?.abort();
      const request = new AbortController();
      refresh = request;
      try {
        const {loadStagePackage} = await import('../features/worlds/stage-package');
        const modules = await loadStagePackage(request.signal,props.render.imports,true,await props.channel.readCatalog(),props.render.rules.length);
        if (request.signal.aborted || signal.aborted) return;
        catalogRevision=revision;
        const next = JSON.stringify(modules.instances ?? {});
        if (instances === next) return;
        instances = next;
        port.postMessage({type:'plugins',modules,componentScopes:scopes.bind(modules,true)});
      } catch (reason) {
        if (!request.signal.aborted && !signal.aborted) notify({error:String(reason)});
      }
    }
    port.postMessage({type:'connection', connected:props.channel.connected});
    const sendConfig = () => port.postMessage({type:'session-config', value:props.details.current});
    const unsubscribeConfig = props.details.subscribe(sendConfig);
    if (initial.kind === 'stage' && initial.runtimeConfig !== props.details.current) sendConfig();
    void refreshPlugins();
    const off = props.channel.subscribe(event => {
      if (event.event === 'plugins.catalog.updated') void refreshPlugins();
      port.postMessage({type:'event',event});
    });
    const unwatch = props.channel.watch(() => {
      port.postMessage({type:'connection',connected:props.channel.connected});
      if (props.channel.connected) void refreshPlugins();
    });
    signal.addEventListener('abort',() => {
      refresh?.abort(); off(); unwatch(); unsubscribeConfig(); setVoicePort(null);
    },{once:true});
  }
  return <><ComponentFrame title="舞台" size="stage" className={styles.preview} prepare={prepare} deployment={deployment}
    sessionId={props.session.id} worldId={props.render.world.id} fontSize={props.fontSize}
    calibrate={props.channel.calibrate} onConnect={connect} onReadyChange={props.onReadyChange} onFailure={props.onFailure}
    onBusy={props.onBusy} onCommandError={(method,code) => notifySessionCommandError(method,code,notify)}/>
    <ComposerModelSelect key={props.session.id} port={voicePort} ready={props.ready} session={props.session} disabled={props.modelDisabled} onSaved={props.onSessionSaved}/>
    {voicePort && <VoiceControl port={voicePort} ready={props.ready}/>}</>;
}
