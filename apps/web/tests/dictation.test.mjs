import test from 'node:test';
import assert from 'node:assert/strict';
import {voiceDraft} from '../src/frame/voice-draft.ts';
import {VoicePress, holdToSendMs} from '../src/stage-host/push-to-talk.ts';
import {startDictation} from '../src/stage-host/dictation.ts';

test('speech revisions replace only the captured selection, and never overwrite a newer draft', () => {
  const runtime = {draft:'甲乙丙',draftRevision:0,edit(text){this.draft=text;this.draftRevision++;}};
  const update = voiceDraft(runtime, 1, 2);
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

test('dictation maps textarea offsets to the original multiline draft', () => {
  const runtime = {draft:'一\r\n二\r\n三',draftRevision:0,edit(text){this.draft=text;this.draftRevision++;}};
  assert.equal(voiceDraft(runtime, 2, 3)('“替换”'), 'ok');
  assert.equal(runtime.draft, '一\r\n“替换”\r\n三');
});

test('Web Speech replaces interim results and flushes final words after stop', t => {
  const result = (transcript,isFinal) => Object.assign([{transcript}],{isFinal});
  let receiver;
  class BrowserSpeech {
    constructor(){receiver=this;}
    start(){}
    stop(){this.onresult({results:[result('hello',true),result(' world',true)]});this.onend();}
    abort(){}
  }
  globalThis.window = {webkitSpeechRecognition:BrowserSpeech,isSecureContext:true};
  t.after(()=>delete globalThis.window);
  const events = [];
  const recording = startDictation('en',event=>events.push(event));
  assert.equal(receiver.lang,'en-US');
  assert.equal(receiver.interimResults,true);
  receiver.onresult({results:[result('he',false)]});
  receiver.onresult({results:[result('hello',true),result(' wo',false)]});
  recording.stop();
  assert.deepEqual(events,[
    {phase:'result',text:'he',confirmedText:''},
    {phase:'result',text:'hello wo',confirmedText:'hello'},
    {phase:'result',text:'hello world',confirmedText:'hello world'},
    {phase:'end'},
  ]);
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

test('a short first press remains manual however late recognition finishes', () => {
  const press = new VoicePress(3,100);
  assert.equal(press.release(3,100 + holdToSendMs - 1),'wait');
  press.confirmedText = '保留草稿';
  assert.equal(press.end(),'finish');
  assert.equal(press.textToSend,undefined);
});

test('a long press waits for its own release and the final recognition event, in either order', () => {
  const early = new VoicePress('space',0);
  early.confirmedText = '一';
  assert.equal(early.end(),'wait');
  assert.equal(early.release(2,2500),'wait');
  assert.equal(early.textToSend,undefined);
  assert.equal(early.release('space',2000),'finish');
  assert.equal(early.textToSend,'一');

  const late = new VoicePress(1,10);
  assert.equal(late.release(1,2011),'stop');
  assert.equal(late.release(1,2012),'wait');
  assert.equal(late.textToSend,undefined);
  late.confirmedText = '一二';
  assert.equal(late.end(),'finish');
  assert.equal(late.textToSend,'一二');
});

test('unconfirmed speech and click-only activation cannot send an existing draft', () => {
  const held = new VoicePress(8,0);
  held.release(8,5000);
  held.confirmedText = '   ';
  held.end();
  assert.equal(held.textToSend,undefined);
  const click = new VoicePress(null,0);
  click.confirmedText = '有结果';
  assert.equal(click.end(),'finish');
  assert.equal(click.textToSend,undefined);
});
