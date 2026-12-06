import test from 'node:test';
import assert from 'node:assert/strict';
import {voiceDraft} from '../src/frame/voice-draft.ts';
import {startDictation} from '../src/stage-host/dictation.ts';

test('speech revisions replace only the captured selection, and never overwrite a newer draft', () => {
  const runtime = {draft:'甲乙丙',draftRevision:0,edit(text){this.draft=text;this.draftRevision++;}};
  const update = voiceDraft(runtime, text=>'甲'+text+'丙');
  assert.equal(update('好'),'ok');
  assert.equal(update('好啊'),'ok');
  assert.equal(runtime.draft,'甲好啊丙');
  assert.equal(update(''),'ok');
  assert.equal(runtime.draft,'甲乙丙');
  assert.equal(update('啊'.repeat(100000)),'limit');
  runtime.edit('行动建议');
  assert.equal(update('迟到的结果'),'changed');
  assert.equal(runtime.draft,'行动建议');
});

test('Web Speech replaces interim results and flushes final words after stop', t => {
  let receiver;
  class BrowserSpeech {
    constructor(){receiver=this;}
    start(){}
    stop(){this.onresult({results:[[{transcript:'hello'}],[{transcript:' world'}]]});this.onend();}
    abort(){}
  }
  globalThis.window = {webkitSpeechRecognition:BrowserSpeech,isSecureContext:true};
  t.after(()=>delete globalThis.window);
  const events = [];
  const recording = startDictation('en',event=>events.push(event));
  assert.equal(receiver.lang,'en-US');
  assert.equal(receiver.interimResults,true);
  receiver.onresult({results:[[{transcript:'he'}]]});
  recording.stop();
  assert.deepEqual(events,[{phase:'result',text:'he'},{phase:'result',text:'hello world'},{phase:'end'}]);
  recording.cancel();
  assert.equal(receiver.onresult,null);
});

test('native events belong to one attempt and unsubscribe on cancellation', t => {
  const sent = [];
  const bridge = {postMessage:raw=>sent.push(JSON.parse(raw)),onmessage:null};
  globalThis.window = {SRSpeech:bridge};
  t.after(()=>delete globalThis.window);
  const events = [];
  const recording = startDictation('ja',e=>events.push(e));
  const {id,language} = sent[0];
  assert.equal(language,'ja-JP');
  for (const token of ['expired',id]) bridge.onmessage({data:JSON.stringify({id:token,phase:'result',text:'駅'})});
  recording.stop();
  recording.cancel();
  assert.equal(events.length,1);
  assert.deepEqual(sent.map(v=>v.action),['start','stop','cancel']);
  assert.equal(bridge.onmessage,null);
});

test('insecure origins and browsers without a recognizer report a usable error',t=>{
  globalThis.window={isSecureContext:false};
  t.after(()=>delete globalThis.window);
  assert.throws(()=>startDictation('en',()=>{}),/voiceSecure/);
  window.isSecureContext=true;
  assert.throws(()=>startDictation('en',()=>{}),/voiceUnavailable/);
});
