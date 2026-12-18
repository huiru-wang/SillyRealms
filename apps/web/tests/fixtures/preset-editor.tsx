import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { NotificationProvider } from '../../src/components/ui/Notifications';
import { ManagementProvider } from '../../src/app/ManagementData';
import { PresetLibraryPage } from '../../src/features/presets/PresetLibraryPage';
import '../../src/styles/reset.css';
import '../../src/styles/tokens.css';
import '../../src/styles/globals.css';
import '../../src/styles/components.css';

function check(value: unknown, label: string) {
  if (!value) throw Error(label);
}
function field(selector: string) {
  const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector);
  if (!el) throw Error('Missing ' + selector);
  return el;
}
async function change(selector: string, value: string) {
  const el = field(selector);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
  await act(async () => {
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
}
async function waitFor(selector: string) {
  for (let i = 0; i < 50; i++) {
    if (document.querySelector(selector)) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  throw Error('Missing ' + selector);
}
async function click(label: string) {
  const el = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.getAttribute('aria-label') === label || item.textContent?.trim() === label,
  );
  if (!el || el.disabled) throw Error('Missing button ' + label);
  await act(async () => el.click());
}

async function run() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const preset = {
    definition: {
      id: 'mine',
      name: 'Demo',
      instructions: [{ id: 'intro', content: 'Intro' }],
      context: { maxContextTokens: 10000, maxOutputTokens: 1000 },
      tools: [],
    },
    revision: 5,
    updatedAt: 101,
    referenceCount: 2,
    editable: true,
    instructionsEditable: true,
    deletable: false,
    isDefault: true,
  };
  const standard = {
    ...preset,
    definition: { ...preset.definition, id: 'narrative', name: 'Standard' },
    referenceCount: 0,
    isDefault: false,
    instructionsEditable: false,
  };
  const page = (...items: unknown[]) => ({ items, hasMore: false, nextCursor: null });
  let saved: any, preview: any;
  window.fetch = async (url, init) => {
    const path = String(url).split('?')[0].slice('/api/v1/'.length);
    if (path === 'agent-definitions')
      check(String(url) === '/api/v1/agent-definitions?limit=50', 'Unexpected preset list parameters');
    if (path === 'agent-definitions/items/narrative')
      return Response.json({ success: true, errorCode: null, errorMessage: '', data: standard });
    if (path === 'agent-definitions/items/narrative/copy') {
      const { definition } = JSON.parse(String(init!.body));
      return Response.json({
        success: true,
        errorCode: null,
        errorMessage: '',
        data: {
          ...preset,
          definition: { ...definition, id: 'copy' },
          referenceCount: 0,
          deletable: true,
          isDefault: false,
        },
      });
    }
    if (init?.method === 'PUT') {
      saved = JSON.parse(String(init.body));
      return Response.json(
        { success: false, errorCode: 'RESOURCE_CONFLICT', errorMessage: 'Conflict', data: null },
        { status: 409 },
      );
    }
    const data =
      path === 'app-settings'
        ? { item: { locale: 'zh-CN', defaultAgentId: 'mine' } }
        : path === 'agent-definitions'
          ? page(
              { id: 'mine', name: 'Demo', updatedAt: preset.updatedAt, isDefault: true, editable: true },
              { id: 'narrative', name: 'Standard', updatedAt: 100, isDefault: false, editable: true },
              { id: 'locked', name: 'Alpha', updatedAt: 99, isDefault: false, editable: false },
            )
          : path === 'agent-definitions/extensions'
            ? { variables: ['user.name'], tools: [{ id: 'read_materials' }] }
            : path === 'agent-definitions/items/mine'
              ? preset
              : path === 'sessions'
                ? page({ id: 'main-session', title: 'Session', worldName: 'World' })
                : path === 'agent-definitions/preview'
                  ? {
                      groups: ['instructions', 'summary', 'history', 'materials', 'input'].map((name) => ({
                        name,
                        messages: [],
                        tokens: 7,
                      })),
                      toolTokens: 1,
                      totalTokens: 36,
                      remainingTokens: 0,
                      needsSummary: true,
                    }
                  : null;
    if (path === 'agent-definitions/preview') preview = JSON.parse(String(init!.body));
    if (!data) throw Error('Unexpected path ' + path);
    return Response.json({ success: true, errorCode: null, errorMessage: '', data });
  };
  const root = createRoot(document.querySelector('#root')!);
  const router = createMemoryRouter([
    { path: '/', element: <PresetLibraryPage /> },
    { path: '/other', element: <div /> },
  ]);
  await act(async () =>
    root.render(
      <NotificationProvider>
        <ManagementProvider>
          <RouterProvider router={router} />
        </ManagementProvider>
      </NotificationProvider>,
    ),
  );
  await waitFor('aside .sr-workspace-item');
  const rows = document.querySelectorAll<HTMLButtonElement>('aside .sr-workspace-item');
  check(!document.querySelector('aside input,aside select,aside [role="group"]'), 'Preset library must be flat');
  check(
    [...rows].map((row) => row.querySelector('strong')?.textContent).join(',') === 'Demo,Standard,Alpha',
    'Expected descending update order',
  );
  check(
    rows[2].textContent?.includes('只读') &&
      !rows[1].textContent?.includes('只读') &&
      rows[0].querySelector('svg[aria-label="默认"]'),
    'Missing read-only/default markers',
  );
  check(document.querySelector('h1')?.textContent === '预设', 'Incorrect page title');
  check(document.querySelector('button[aria-label="导入"] .lucide-download'), 'Missing import arrow');
  check(
    [...rows].every((row) => row.offsetHeight >= 60 && row.querySelector('time')),
    'Missing two-line preset rows',
  );
  const row = rows[0];
  await act(async () => row.click());
  await waitFor('fieldset [data-row]');
  check(document.querySelector('fieldset')?.getBoundingClientRect().width, 'Missing detail');
  check(document.documentElement.scrollWidth <= innerWidth, 'Horizontal overflow');
  check(document.querySelector<HTMLElement>('[data-row]')!.offsetHeight >= 60, 'Instruction row height');
  await click('更多操作');
  check(
    document.querySelector('[role="menu"]')?.textContent?.includes('导出') &&
      !document.querySelector('[role="menu"] svg'),
    'Export menu must be text only',
  );
  await click('更多操作');
  await click('添加指令');
  await change('[role="dialog"] input', 'Second');
  await change('[role="dialog"] textarea', 'A B');
  field('[role="dialog"] textarea').setSelectionRange(1, 2);
  await change('[role="dialog"] select', 'user.name');
  await click('应用');
  await click('更多操作 Second');
  check(!document.querySelector('[role="menu"] svg'), 'Instruction menu must be text only');
  await click('上移');
  await click('启用 intro');
  check(!saved, 'Apply wrote a preset');
  await click('预览');
  await waitFor('fieldset select option[value=main-session]');
  await change('fieldset select', 'main-session');
  await change('textarea[aria-label="样例输入"]', 'Input');
  await click('生成预览');
  await waitFor('details');
  check(
    document.querySelectorAll('details').length === 5 && document.body.innerText.includes('需要生成新摘要'),
    'Preview sections',
  );
  check(preview.input === 'Input' && preview.sessionId === 'main-session', 'Preview input');
  check(
    !('contextProviders' in preview.definition) && !document.body.innerText.includes('上下文提供者'),
    'Provider selector',
  );
  const [first, second] = preview.definition.instructions;
  check(
    first.name === 'Second' && first.content === 'A<%- user.name %>B' && second.id === 'intro' && !second.enabled,
    'Instruction ordering, insertion or toggle',
  );
  await click('保存');
  check(!saved && document.body.innerText.includes('2 个会话'), 'Shared change was not confirmed');
  await click('保存到原预设');
  await waitFor('[role="alert"]');
  check(!('contextProviders' in saved.definition), 'Provider persisted');
  check(saved.expectedRevision === 5 && saved.expectedReferenceCount === 2, 'Revision or reference count');
  check(document.querySelector('[role="alert"]')?.textContent?.includes('草稿已保留'), 'Conflict was ignored');
  window.confirm = () => false;
  await act(async () => {
    await router.navigate('/other');
  });
  check(
    router.state.location.pathname === '/' && document.querySelector('[data-row="0"]')?.textContent?.includes('Second'),
    'Dirty draft lost',
  );
  window.confirm = () => true;
  await click('放弃修改并重新加载');
  await waitFor('[data-row]');
  check(document.querySelectorAll('[data-row]').length === 1, 'Reload failed');
  await act(async () => rows[1].click());
  await waitFor('[data-row] .sr-switch:disabled');
  check(
    !document.querySelector('[data-grip]') && !document.body.textContent?.includes('添加指令'),
    'Standard instructions are locked',
  );
  check(
    !document.querySelector(
      'fieldset input[readonly], fieldset textarea[readonly], button[aria-label="read_materials"]:disabled',
    ),
    'Standard settings should be editable',
  );
  check(document.documentElement.scrollWidth <= innerWidth, 'Locked instruction overflow');
  await act(async () => document.querySelector<HTMLButtonElement>('[data-row] .sr-row-button')!.click());
  await waitFor('[role="dialog"] textarea[readonly]');
  check(
    !document.querySelector('[role="dialog"]')?.textContent?.includes('应用'),
    'Locked instruction has apply button',
  );
  await click('取消');
  await change('fieldset textarea', 'Updated summary');
  await click('更多操作');
  check(!document.querySelector('[role="menu"]')?.textContent?.includes('删除'), 'Standard preset must not be deleted');
  await click('复制');
  await waitFor('[data-grip]');
  check(field('fieldset textarea').value === 'Updated summary', 'Copy dropped the edited configuration');
  await click('启用 intro');
  check(document.querySelector('[data-row] .sr-switch[aria-checked="false"]'), 'Copy remains locked');
  await act(async () => root.unmount());
  router.dispose();
}
run().then(
  () => (document.title = 'passed'),
  (e) => {
    document.title = 'failed';
    document.querySelector('#result')!.textContent = String(e.stack ?? e);
  },
);
