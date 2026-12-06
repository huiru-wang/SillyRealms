const {contextBridge, ipcRenderer} = require('electron');
if (process.isMainFrame && location.origin === 'http://127.0.0.1:45760') {
  contextBridge.exposeInMainWorld('SRDesktopSpeech', {
    postMessage: message => ipcRenderer.send('sr:dictation',message),
    listen(callback) {
      const handler = (_event,message) => callback(message);
      ipcRenderer.on('sr:dictation-result',handler);
      return () => ipcRenderer.removeListener('sr:dictation-result',handler);
    },
  });
}
