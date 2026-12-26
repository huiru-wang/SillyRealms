import {ipcMain, type BrowserWindow} from 'electron';
import {spawn, type ChildProcessWithoutNullStreams} from 'node:child_process';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
import {managementPage} from './config.ts';

export function bindSpeech(window:BrowserWindow, helpers:string) {
  const contents = window.webContents;
  let active: {id:string; child:ChildProcessWithoutNullStreams} | undefined;
  function cancel() {
    const prior = active;
    active = undefined;
    prior?.child.kill();
  }
  function command(event:Electron.IpcMainEvent, raw:unknown) {
    const frame = event.senderFrame;
    if (event.sender !== contents || !frame || frame !== contents.mainFrame ||
        !managementPage(new URL(frame.url)) || typeof raw !== 'string' || raw.length > 256) return;
    let message;
    try { message = JSON.parse(raw); } catch { return; }
    if (typeof message?.id !== 'string' || !/^[\w-]{1,80}$/.test(message.id)) return;
    if (message.action !== 'start') {
      if (active?.id !== message.id) return;
      if (message.action === 'cancel') cancel();
      else if (message.action === 'stop') active?.child.stdin.write('stop\n');
      return;
    }
    if (!['zh-CN','en-US','ja-JP'].includes(message.language) || !window.isFocused()) {
      frame.send('sr:dictation-result',JSON.stringify({id:message.id,phase:'error',code:'voiceUnavailable'}));
      return;
    }
    cancel();
    const child = spawn(join(helpers,process.platform === 'win32' ? 'dictate.exe' : 'dictate'),[message.language],{windowsHide:true});
    active = {id:message.id,child};
    const emit = (data:object) => {
      if (active?.child === child && !contents.isDestroyed() && frame === contents.mainFrame)
        frame.send('sr:dictation-result',JSON.stringify({...data,id:message.id}));
    };
    // A stop arriving as the helper exits may race the stdin pipe closing.
    child.stdin.on('error',()=>{});
    child.stderr.resume();
    const lines = createInterface({input:child.stdout});
    lines.on('line',line=>{
      try { emit(JSON.parse(line)); } catch { emit({phase:'error',code:'voiceFailed'}); cancel(); }
    });
    child.once('error',()=>{emit({phase:'error',code:'voiceUnavailable'}); if (active?.child===child) cancel();});
    child.once('close',code=>{
      if (active?.child !== child) return;
      emit(code === 0 ? {phase:'end'} : {phase:'error',code:'voiceFailed'});
      active = undefined;
    });
  }
  ipcMain.on('sr:dictation',command);
  contents.on('did-start-navigation',details=>{if(details.isMainFrame && !details.isSameDocument) cancel();});
  contents.on('render-process-gone',cancel);
  window.once('closed',()=>{cancel(); ipcMain.removeListener('sr:dictation',command);});
}
