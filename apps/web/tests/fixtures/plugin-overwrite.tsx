import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter, Route, Routes} from 'react-router-dom';
import {NotificationProvider} from '../../src/components/ui/Notifications';
import {PluginsPage} from '../../src/features/plugins/PluginsPage';

async function run() {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT:true});
  let confirmations = 0;
  let uploads = 0;
  const item = {id:'acme/weather', name:'Weather', version:'2.0.0', enabled:true};
  window.fetch = async (_input, init) => {
    let data: unknown = {items:[item]};
    let status = 200;
    if (init?.method === 'POST') {
      uploads++;
      const body = init.body as FormData;
      if (!body.has('confirmation')) {
        data = {id:item.id,name:item.name,currentVersion:item.version,incomingVersion:'1.0.0',pending:false,token:'valid'};
        status = 409;
      } else {
        if (body.get('confirmation') !== 'valid' || (body.get('file') as File).name !== 'weather.zip') throw Error('wrong confirmation');
        confirmations++;
        data = {item:{...item,version:'1.0.0'}};
      }
    }
    return Response.json({success:status===200,errorCode:status===200?null:'PLUGIN_OVERWRITE_CONFIRMATION',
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
  if (fields !== '当前版本2.0.0导入版本1.0.0') throw Error('Incorrect versions: '+fields);
  await act(async () => click('取消'));
  if (document.querySelector('[role=dialog]') || confirmations || uploads!==1) throw Error('Cancel must not upload again');
  await selectFile();
  await act(async () => click('确认覆盖'));
  await waitForDialog(false);
  if (Number(confirmations)!==1 || Number(uploads)!==3 || document.querySelector('[role=dialog]')) throw Error('Overwrite not completed');
  if (!document.querySelector('dd') || !document.body.textContent?.includes('1.0.0')) throw Error('Catalog version not refreshed');
  await act(async () => root.unmount());
}
run().then(()=>document.title='passed', error=>{
  document.title='failed';
  document.querySelector('#result')!.textContent=String(error.stack ?? error);
});
