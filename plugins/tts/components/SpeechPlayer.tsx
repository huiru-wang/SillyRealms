import React from 'react';
import Playback from './Playback';

export default function SpeechPlayer({profileId, text, controls, children, onReady, onStateChange, onEnded}) {
  return <Playback {...{profileId, text, controls, onReady, onStateChange, onEnded}}>{children}</Playback>;
}
