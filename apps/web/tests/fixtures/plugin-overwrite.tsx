import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter, Route, Routes} from 'react-router-dom';
import {NotificationProvider} from '../../src/components/ui/Notifications';
import {PluginsPage} from '../../src/features/plugins/PluginsPage';

async function run() {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT:true});
  let confirmations = 0;
  let uploads = 0;
  let orphan = false;
  let first = false;
  const item = {id:'acme/weather', name:'Weather', version:'2.0.0', enabled:true};
  window.fetch = async (_input, init) => {
    let data: unknown = {items:[item]};
    let status = 200;
    if (init?.method === 'POST') {
      uploads++;
      const body = init.body as FormData;
      if (!body.has('confirmation')) {
        data = {id:item.id, publisher:'acme', exists:!first, currentVersion:orphan || first ? null : item.version,
          incomingVersion:'1.0.0', token:'valid', presets:orphan ? [] : [{id:'one',exists:true},{id:'two',exists:false}]};
        status = 409;
      } else {
        if (body.get('confirmation') !== 'valid' || (body.get('file') as File).name !== 'weather.zip') throw Error('wrong confirmation');
        const expected = first || orphan ? '[]' : '["two"]';
        if (body.get('selectedPresetIds') !== expected) throw Error('Incorrect selection');
        confirmations++;
        data = {item:{...item,version:'1.0.0',ui:{settings:'Settings'}}};
      }
    }
    return Response.json({success:status===200,errorCode:status===200?null:'PLUGIN_INSTALL_CONFIRMATION',
      errorMessage:status===200?'':'确认覆盖',data}, {status});
  };
  const root = createRoot(document.querySelector('#root')!);
  await act(async () => root.render(<MemoryRouter initialEntries={['/plugins/acme/weather']}><NotificationProvider><Routes>
    <Route path="/plugins/:publisher/:name" element={<PluginsPage/>}/>
  </Routes></NotificationProvider></MemoryRouter>));
  async function selectFile() {
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
    const transfer = new DataTransfer();
    transfer.items.add(new File(['package'], 'weather.zip'));
    input.files = transfer.files;
    await act(async () => { input.dispatchEvent(new Event('change', {bubbles:true})); });
    await waitForDialog(true);
  }
  async function waitForDialog(visible: boolean) {
    for (let i = 0; i < 50; i++) {
      if (Boolean(document.querySelector('[role=dialog]')) === visible) return;
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    }
    throw Error('Timed out waiting for overwrite dialog visibility: '+visible);
  }
  function click(label: string) {
    const button = [...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')].find(b=>b.textContent===label);
    if (!button) throw Error('Missing button '+label);
    button.click();
  }
  await selectFile();
  const fields = document.querySelector('[role=dialog] dl')?.textContent;
  if (fields !== '发布者acme导入版本1.0.0当前版本2.0.0') throw Error('Incorrect versions: '+fields);
  await act(async () => click('取消'));
  if (document.querySelector('[role=dialog]') || confirmations || uploads!==1) throw Error('Cancel must not upload again');
  const detailTabs = document.querySelectorAll('nav button[data-variant="tab"]');
  if (detailTabs.length !== 1 || detailTabs[0]?.textContent !== '插件管理' || detailTabs[0]?.getAttribute('aria-current') !== 'page') {
    throw Error('A plugin without settings must show its active management tab');
  }
  await selectFile();
  const boxes = () => [...document.querySelectorAll<HTMLInputElement>('[role=dialog] input[type=checkbox]')];
  if (boxes().length !== 2 || !boxes().every(box => box.checked)) throw Error('Missing default selections');
  if (!boxes()[0].parentElement?.textContent?.includes('已存在') || boxes()[1].parentElement?.textContent?.includes('已存在')) throw Error('Incorrect overwrite labels');
  await act(async () => boxes()[0].click());
  await act(async () => click('确认导入'));
  await waitForDialog(false);
  if (Number(confirmations)!==1 || Number(uploads)!==3 || document.querySelector('[role=dialog]')) throw Error('Overwrite not completed');
  if (!document.querySelector('dd') || !document.body.textContent?.includes('1.0.0')) throw Error('Catalog version not refreshed');
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('nav button[data-variant="tab"]')];
  const [management, settings] = tabs;
  if (tabs.length !== 2 || management.getAttribute('aria-current') !== 'page' || settings.textContent !== '插件设置') {
    throw Error('A plugin with settings must open on the management tab');
  }
  const publisher = document.querySelector('dt');
  if (publisher?.textContent !== '发布者' || publisher.nextElementSibling?.querySelector('code')?.textContent !== item.id) {
    throw Error('Publisher must display the full plugin ID');
  }
  await act(async () => settings.click());
  if (settings.getAttribute('aria-current') !== 'page' || !publisher.closest('section')?.hidden) {
    throw Error('Settings tab did not open');
  }
  await act(async () => management.click());
  orphan = true;
  await selectFile();
  const dialog = document.querySelector('[role=dialog]')!;
  if (dialog.querySelector('dl')?.textContent !== '发布者acme导入版本1.0.0当前版本未知' || boxes().length) {
    throw Error('Incorrect orphan summary');
  }
  await act(async () => click('取消'));
  if (Number(uploads)!==4) throw Error('Cancel must preserve old files');
  await selectFile();
  await act(async () => click('确认导入'));
  await waitForDialog(false);
  if (Number(confirmations)!==2 || Number(uploads)!==6) throw Error('Old files were not confirmed');
  first = true;
  orphan = false;
  await selectFile();
  if (document.querySelector('[role=dialog] dl')?.textContent !== '发布者acme导入版本1.0.0') throw Error('Incorrect first install');
  for (const box of boxes()) await act(async () => box.click());
  await act(async () => click('确认导入'));
  await waitForDialog(false);
  if (Number(confirmations)!==3 || Number(uploads)!==8) throw Error('Did not install without presets');
  await act(async () => root.unmount());
}
run().then(()=>document.title='passed', error=>{
  document.title='failed';
  document.querySelector('#result')!.textContent=String(error.stack ?? error);
});
