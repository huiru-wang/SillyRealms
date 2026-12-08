import React from 'react';
import {SR,useSRState} from '@sillyrealms/sdk';
import VoiceProfiles from 'sillyrealms/tts/VoiceProfiles';
import CharacterPhoto from './CharacterPhoto';

export default function KoharuPortrait(){
  const voice = useSRState('xiaoheVoiceProfile', {scope:'global'});
  const [saving,setSaving] = React.useState(false);
  const [error,setError] = React.useState('');
  const busy = React.useRef(false);
  async function choose(id) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true); setError('');
    try {
      const receipt = await voice.set(id || '');
      if (!receipt?.success) throw Error(receipt?.errorCode === 'STATE_WRITE_LOCKED'
        ? '世界正在生成台词，结束后可重新选择音色。' : '小禾的音色未能保存，请重试。');
    } catch (failure) {setError(failure.message);}
    finally {busy.current = false; setSaving(false);}
  }
  return <div style={{maxWidth:520}}>
    <CharacterPhoto image="koharu-portrait.jpg" name="小禾" caption="刚领证，越紧张越要嘴硬。"/>
    <fieldset disabled={voice.loading || saving || !!voice.error} style={{border:0,padding:0,margin:'16px 0'}}>
      <legend>小禾的朗读音色</legend>
      <VoiceProfiles value={voice.value || null} onChange={choose}/>
      <small>选择后自动保存，供这个世界的所有会话使用。留空时仅显示台词。</small>
    </fieldset>
    {(error || voice.error) && <SR.ErrorNotification message={error || voice.error.message}/>}
    {voice.error && <button type="button" className="sr-button" onClick={voice.refresh}>重新读取</button>}
  </div>;
}
