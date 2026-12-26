import { app, BrowserWindow, dialog, Menu, safeStorage, session, shell, utilityProcess } from 'electron';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { homedir, release } from 'node:os';
import { join } from 'node:path';
import { authHeader, desktopDataRoot, desktopStorageName, managementPage, sidebarMaterial, stagePage, webOrigin } from './config.ts';
import { windowsVault, type CredentialCall } from './credentials.ts';

import {bindSpeech} from './speech.ts';

let window: BrowserWindow | null = null;
let child: Electron.UtilityProcess | null = null;
let ready = false;
let quitting = false;
let token = '';
let dataRoot: string;
const partition = 'persist:sr-next';

function configureSession() {
  const isolated = session.fromPartition(partition);
  isolated.setPermissionCheckHandler(() => false);
  isolated.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  isolated.webRequest.onBeforeSendHeaders((request, respond) => {
    const headers = request.requestHeaders;
    for (const key of Object.keys(headers)) if (key.toLowerCase() === authHeader) delete headers[key];
    const url = new URL(request.url);
    if (ready && token && url.origin === webOrigin && url.pathname.startsWith('/api/') &&
        window && request.webContentsId === window.webContents.id &&
        request.frame?.frameTreeNodeId === window.webContents.mainFrame.frameTreeNodeId && request.initiatorOrigin === webOrigin &&
        managementPage(new URL(window.webContents.getURL())) &&
        (request.resourceType === 'xhr' || request.resourceType === 'other')) {
      headers[authHeader] = token;
    }
    respond({ requestHeaders: headers });
  });
  isolated.on('will-download', (event, item, contents) => {
    if (!window || contents !== window.webContents || !item.getURL().startsWith('blob:' + webOrigin + '/')) {
      event.preventDefault();
    }
  });
}

function showWindow() {
  if (!ready || quitting) return;
  if (window) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return;
  }
  const material = sidebarMaterial(process.platform, release());
  const current = new BrowserWindow({
    title: 'SillyRealms', width: 1240, height: 860,
    backgroundColor: material ? '#00000000' : '#17151f',
    titleBarStyle: 'default',
    ...(process.platform === 'darwin'
      ? { vibrancy: 'sidebar' }
      : { backgroundMaterial: material === 'acrylic' ? material : 'none', autoHideMenuBar: true }),
    webPreferences: { preload: join(__dirname,'speech-preload.cjs'), partition, sandbox: true, nodeIntegration: false, contextIsolation: true, webSecurity: true },
  });
  window = current;
  bindSpeech(current, join(app.isPackaged ? join(process.resourcesPath,'sr') : join(app.getAppPath(),'..','content'),'speech'));
  current.on('page-title-updated', event => event.preventDefault());
  current.on('closed', () => { window = null; });
  const contents = current.webContents;
  if (material) {
    contents.on('dom-ready', () => {
      if (managementPage(new URL(contents.getURL()))) {
        void contents.insertCSS(':root { --sr-window-backdrop: transparent; }').catch(error => {
          if (!contents.isDestroyed()) console.warn('Could not enable sidebar material', error);
        });
      }
    });
  }
  contents.on('will-frame-navigate', event => {
    const url = new URL(event.url);
    if (!(event.isMainFrame ? managementPage(url) : stagePage(url))) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    const target = new URL(url);
    if (['https:', 'http:'].includes(target.protocol) && !target.username && !target.password) {
      void dialog.showMessageBox(current, { message: '在默认浏览器中打开链接？', detail: target.href,
        buttons: ['取消', '打开'], defaultId: 0, cancelId: 0 }).then(({ response }) => {
        if (response === 1) return shell.openExternal(target.href);
      }).catch(() => {});
    }
    return { action: 'deny' };
  });
  void current.loadURL(webOrigin).catch(error => {
    if (!current.isDestroyed() && !quitting) dialog.showErrorBox('页面加载失败', String(error));
  });
}

function start() {
  if (child || quitting) return;
  ready = false;
  token = randomBytes(32).toString('hex');
  const resources = app.isPackaged ? join(process.resourcesPath, 'sr') : join(app.getAppPath(), '..', 'content');
  let reason = '';
  const vault = windowsVault(dataRoot, safeStorage);
  const service = utilityProcess.fork(join(resources, 'runtime', 'service.cjs'), [], { serviceName: 'SillyRealms Server' });
  child = service;
  service.on('message', message => {
    if (child !== service) return;
    if (message.type === 'credential' && process.platform === 'win32') {
      void vault(message as CredentialCall).then(reply => { if (child === service) service.postMessage(reply); });
    }
    if (message.type === 'error') reason = message.message;
    if (message.type === 'ready' && !quitting) { ready = true; showWindow(); }
  });
  service.once('exit', code => {
    child = null;
    ready = false;
    token = '';
    if (quitting) { app.quit(); return; }
    // Keep the app alive on Windows while the recovery dialog replaces its only window.
    const oldWindow = window;
    window = null;
    oldWindow?.destroy();
    void dialog.showMessageBox({
      type: 'error', message: '桌面服务已停止', detail: (reason || '退出码 ' + code) + '\n数据目录：' + dataRoot,
      buttons: ['重新启动', '退出'], cancelId: 1,
    }).then(({ response }) => { if (response === 0) start(); else app.quit(); });
  });
  service.postMessage({ type: 'start', resources, root: dataRoot, token, parentPid: process.pid });
}

app.setName('SillyRealms');
if (!app.commandLine.hasSwitch('user-data-dir')) {
  const profile = join(app.getPath('appData'), desktopStorageName);
  mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', showWindow);
  app.on('activate', showWindow);
  app.on('window-all-closed', () => { if (ready && process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', event => {
    if (!child) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    const service = child;
    service.postMessage({ type: 'stop' });
    setTimeout(() => {
      if (child !== service) return;
      dialog.showErrorBox('桌面服务未正常退出', '服务超时，下次打开时将检查中断的会话。');
      service.kill();
    }, 30000).unref();
  });
  void app.whenReady().then(async () => {
    dataRoot = app.commandLine.hasSwitch("user-data-dir") ? join(app.getPath("userData"),"data") : desktopDataRoot(process.platform, homedir(), process.env.LOCALAPPDATA);
    await mkdir(dataRoot, { recursive: true });
    configureSession();
    const menu = Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
      { label: '文件', submenu: [
        { label: '打开数据目录', click: () => { void shell.openPath(dataRoot).then(message => {
          if (message) dialog.showErrorBox('无法打开数据目录', message);
        }); } }, { role: process.platform === 'darwin' ? 'close' : 'quit' },
      ] }, { role: 'editMenu' }, { role: 'windowMenu' },
    ]);
    Menu.setApplicationMenu(menu);
    start();
  }).catch(error => { dialog.showErrorBox('无法启动 SillyRealms', String(error)); app.quit(); });
}
