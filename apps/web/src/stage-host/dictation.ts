import {randomId} from '../random-id.ts';

export type VoiceEvent = {phase:'result';text:string;confirmedText?:string} | {phase:'level';level:number} |
  {phase:'end'|'cancelled'} | {phase:'error';code:'voicePermission'|'voiceUnavailable'|'voiceFailed'};
export type Dictation = {stop():void; cancel():void};
type Emit = (event:VoiceEvent) => void;
type SystemRecognition = {
  lang:string; interimResults:boolean; continuous:boolean;
  onresult: ((e:{results:ArrayLike<ArrayLike<{transcript:string}> & {isFinal:boolean}>})=>void) | null;
  onerror: ((e:{error:string})=>void) | null;
  onend: (()=>void) | null; onsoundstart:(()=>void)|null; onsoundend:(()=>void)|null;
  start():void; stop():void; abort():void;
};
type NativeMessage = {action:'start'|'stop'|'cancel'; id:string; language?:string};
type NativeBridge = {postMessage(data:string):void;onmessage:((message:{data:string})=>void)|null};

export function startDictation(language:string, emit:Emit): Dictation {
  const host = window as Window & {
    SRSpeech?:NativeBridge;
    SRDesktopSpeech?:{postMessage(data:string):void;listen(callback:(data:string)=>void):()=>void};
    SpeechRecognition?:new()=>SystemRecognition;
    webkitSpeechRecognition?:new()=>SystemRecognition;
  };
  const lang = ({en:'en-US',ja:'ja-JP'} as Record<string,string>)[language] ?? language;
  if (host.SRSpeech || host.SRDesktopSpeech) {
    const bridge = (host.SRSpeech ?? host.SRDesktopSpeech)!;
    const id = randomId();
    const send = (action:NativeMessage['action']) => bridge.postMessage(JSON.stringify({action,id,language:lang}));
    const receive = (data:string) => {
      const value = JSON.parse(data);
      if (value.id === id) emit(value);
    };
    let unsubscribe:()=>void;
    if ('listen' in bridge) unsubscribe = bridge.listen(receive);
    else {
      bridge.onmessage = e=>receive(e.data);
      unsubscribe = ()=>{bridge.onmessage=null;};
    }
    try { send('start'); } catch (e) { unsubscribe(); throw e; }
    return {stop:()=>send('stop'), cancel:()=>{unsubscribe();send('cancel');}};
  }
  const Recognition = host.SpeechRecognition ?? host.webkitSpeechRecognition;
  if (!window.isSecureContext) throw Error('sessions:voiceSecure');
  if (!Recognition) throw Error('sessions:voiceUnavailable');
  const rec = new Recognition();
  rec.lang = lang;
  rec.continuous = true;
  rec.interimResults = true;
  rec.onresult = e => {
    const results = Array.from(e.results);
    const transcript = (item: typeof results[number]) => item[0]?.transcript ?? '';
    emit({phase:'result', text:results.map(transcript).join(''),
      confirmedText:results.filter(item => item.isFinal).map(transcript).join('')});
  };
  rec.onsoundstart = () => emit({phase:'level',level:0.75});
  rec.onsoundend = () => emit({phase:'level',level:0});
  rec.onend = () => emit({phase:'end'});
  rec.onerror = ({error}) => {
    if (error === 'aborted' || error === 'no-speech') emit({phase:'cancelled'});
    else emit({phase:'error',code:error === 'not-allowed' || error === 'service-not-allowed' ? 'voicePermission' :
      error === 'language-not-supported' ? 'voiceUnavailable' : 'voiceFailed'});
  };
  rec.start();
  return {stop:()=>rec.stop(),cancel:()=>{
    rec.onend = rec.onerror = rec.onsoundstart = rec.onsoundend = rec.onresult = null;
    rec.abort();
  }};
}
