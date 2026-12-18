import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ManagementProvider } from '../../src/app/ManagementData';
import { NotificationProvider } from '../../src/components/ui/Notifications';
import { SettingsPage } from '../../src/features/settings/SettingsPage';

function check(value: unknown, message: string) {
  if (!value) throw Error(message);
}

async function run() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const item = { locale: 'zh-CN', defaultApiModelConfigId: null, coverMosaicDensity: 24, proxyUrl: null };
  const patches: unknown[] = [];
  let fail = false;
  window.fetch = async (url, init) => {
    const path = String(url).split('?')[0];
    const ok = (data: unknown) => Response.json({ success: true, errorCode: null, errorMessage: '', data });
    if (path.endsWith('/app-settings')) {
      if (init?.method === 'PATCH') {
        const patch = JSON.parse(String(init.body));
        patches.push(patch);
        if (fail)
          return Response.json(
            { success: false, errorCode: 'INVALID_REQUEST', errorMessage: 'Invalid model', data: null },
            { status: 400 },
          );
        Object.assign(item, patch);
      }
      return ok({ item });
    }
    if (path.endsWith('/api-model-configs'))
      return ok({ items: [{ id: 'a', name: 'Alpha', modelId: 'one' }], hasMore: false, nextCursor: null });
    if (path.endsWith('/themes') || path.endsWith('/markdown-styles')) return ok({ items: [], invalid: [] });
    throw Error('Unexpected request ' + path);
  };
  const root = createRoot(document.querySelector('#root')!);
  await act(async () =>
    root.render(
      <NotificationProvider>
        <ManagementProvider>
          <SettingsPage />
        </ManagementProvider>
      </NotificationProvider>,
    ),
  );
  async function waitFor(selector: string) {
    for (let i = 0; i < 50; i++) {
      if (document.querySelector(selector)) return;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    throw Error('Missing ' + selector);
  }
  await waitFor('option[value="a"]');
  const model = document.querySelector<HTMLButtonElement>('button[aria-label="默认模型"]')!;
  check(model && model.closest('.settings-group')?.querySelectorAll('button').length === 1, 'Unexpected save button');
  check(document.querySelectorAll('.lucide-download').length === 2, 'Theme and CSS import arrows');
  async function choose(index: number) {
    await act(async () => model.click());
    const options = document.querySelectorAll<HTMLElement>('[role="option"]');
    await act(async () => options[index].click());
  }
  await choose(1);
  await waitFor('[role="status"] .sr-toast');
  check(
    model.textContent?.includes('Alpha') &&
      document.querySelector('[role="status"] .sr-toast')?.textContent?.includes('叙事配置已保存'),
    'Save and notify',
  );
  await choose(1);
  check(patches.length === 1, 'Reselection submitted a duplicate request');
  fail = true;
  await choose(0);
  await waitFor('[role="alert"] .sr-toast');
  check(
    model.textContent?.includes('Alpha') && document.querySelector('[role="alert"] .sr-toast'),
    'Failed write must retain the saved model and notify',
  );
  fail = false;
  await choose(0);
  await waitFor('button[aria-label="默认模型"] [title="未设置"]');
  check(model.textContent?.includes('未设置'), 'Failed to clear the model');
  check(
    JSON.stringify(patches) ===
      JSON.stringify(['a', null, null].map((defaultApiModelConfigId) => ({ defaultApiModelConfigId }))),
    'Unexpected fields or writes',
  );
  await act(async () => root.unmount());
}
run().then(
  () => (document.title = 'passed'),
  (e) => {
    document.title = 'failed';
    document.querySelector('#result')!.textContent = String(e.stack ?? e);
  },
);
