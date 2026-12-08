import React from 'react';
import {SR, useSRCapabilities, useSRPlugin} from '@sillyrealms/sdk';
import createPlayer from './Player.js';
import useLabels from './Labels';

export default function Playback({profileId, draft, text, controls, children, onReady, onStateChange, onEnded, disabled}) {
  const {tts} = useSRCapabilities();
  const {kv} = useSRPlugin();
  const t = useLabels();
  const audio = React.useRef(null);
  const latest = React.useRef(null);
  latest.current = {profileId, draft, text, disabled, onEnded, onStateChange, t};
  const player = React.useMemo(() => createPlayer(override => {
    const p = latest.current;
    return {identity:p.draft ?? p.profileId, profileId:p.profileId, draft:p.draft, text:override ?? p.text,
      enabled:!!(p.draft || p.profileId) && !p.disabled && !document.documentElement.hasAttribute('data-preview-inactive')};
  }, () => audio.current, async (input, signal) => {
    const profile = input.draft ?? await kv.get('profile.' + input.profileId);
    signal.throwIfAborted();
    if (!profile?.modelConfigId) throw Error(latest.current.t('missing'));
    const result = await tts.synthesize(profile.modelConfigId, input.text, {...profile.options, mode:'sync',
      expectedModel:{providerId:profile.providerId, modelId:profile.modelId}, signal});
    return result.audio;
  }), [tts, kv]);
  const state = React.useSyncExternalStore(player.subscribe, player.getSnapshot);
  React.useLayoutEffect(() => {
    const observer = new MutationObserver(() => {
      if (document.documentElement.hasAttribute('data-preview-inactive')) player.clear();
    });
    observer.observe(document.documentElement,{attributes:true, attributeFilter:['data-preview-inactive']});
    return () => { observer.disconnect(); player.clear(); };
  }, [player, profileId]);
  React.useLayoutEffect(() => {
    if (!draft) player.clear();
  }, [player, text, !!draft]);
  React.useEffect(() => { onReady?.(player); return () => onReady?.(null); }, [player, onReady]);
  React.useEffect(() => { latest.current.onStateChange?.(state); }, [state]);
  const busy = state.status === 'synthesizing' || state.status === 'playing';
  const format = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2,'0');
  return <>
    <audio ref={audio} hidden onPlaying={() => player.media('playing')} onPause={() => player.media('pause')}
      onTimeUpdate={() => player.media('timeupdate')} onDurationChange={() => player.media('durationchange')}
      onError={() => player.media('error')} onEnded={() => {player.media('ended'); if (player.getSnapshot().status === 'ended') latest.current.onEnded?.();}}/>
    {state.error && <SR.ErrorNotification message={state.error}/>}
    {controls !== 'hidden' && (typeof children === 'function' ? children({...state, play:player.play, stop:player.stop, replay:player.replay}) :
      <div style={{display:'flex', flexWrap:'wrap', gap:'var(--space-2)', alignItems:'center'}}>
        <button type="button" className="sr-button" data-variant={draft ? undefined : 'primary'}
          disabled={!busy && (disabled || !(draft || profileId) || !text?.trim())}
          onClick={() => busy ? player.stop() : void player.play()}>
          {t(busy ? 'stop' : draft ? 'preview' : 'play')}
        </button>
        <button type="button" className="sr-button" disabled={!state.hasAudio || state.status === 'synthesizing'}
          onClick={() => void player.replay()}>{t(state.status === 'blocked' ? 'unblock' : 'replay')}</button>
        {state.status === 'synthesizing' ? <span role="status">{t('waiting')}</span> :
          state.hasAudio && <span>{format(state.time)} / {format(state.duration)}</span>}
      </div>)}
  </>;
}
