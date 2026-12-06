import { expect, it } from 'vitest';
import { executePlugin } from './index.js';
import { readPlugin } from '../../modules/plugins/package.js';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stageArchive } from '../../modules/plugins/archive.js';

it('registers the action suggestions plugin, then executes its output hook with the bound event bridge', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'sr-actions-worker-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const zip = await readFile(new URL('../../../../../plugins/releases/action-suggestions-1.6.1.zip', import.meta.url));
  const staged = await stageArchive(directory, zip);
  const pkg = readPlugin(staged.sourceRoot, staged.id);
  const job = { main: pkg.manifest.main!, sources: pkg.sources };
  expect(await executePlugin(job)).toEqual([
    { name: 'plugin:installed' },
    { name: 'context:afterRender' },
    { name: 'run:afterGenerate', tags: ['sr_ext_actions'] },
  ]);
  const calls: unknown[] = [];
  expect(
    await executePlugin(
      {
        ...job,
        hook: 'run:afterGenerate',
        run: { sessionId: 's', runId: 'r', assistantMessageId: 'a', mode: 'model', input: null },
        input: { kind: 'matches', matches: [{ payload: 'broken' }, { payload: '["尝一口",3,""]' }] },
      },
      (op, args) => {
        calls.push([op, args]);
      },
    ),
  ).toEqual({ data: { items: ['尝一口'] } });
  expect(calls).toEqual([
    ['kv.get', ['maxItems']],
    ['events.emit', ['actions.ready', { items: ['尝一口'] }]],
  ]);
});

it('loads package-relative ES modules and starts each hook with fresh module state', async () => {
  const job = {
    main: 'main.js',
    sources: {
      'main.js':
        "import {next} from './lib/counter.js'; export default {'run:afterGenerate':{handle:()=>({data:next()})}}",
      'lib/counter.js': 'let count=0; export const next=()=>++count',
    },
    hook: 'run:afterGenerate',
    input: { kind: 'text', text: 'story' },
    run: { sessionId: 's', runId: 'r', assistantMessageId: 'a', mode: 'model' as const, input: null },
  };
  for (let i = 0; i < 2; i++) expect(await executePlugin(job)).toEqual({ data: 1 });
});
it('rejects unsupported subscription fields during registration', async () => {
  await expect(
    executePlugin({
      main: 'main.js',
      sources: {
        'main.js': "export default {'run:afterGenerate':{match:[{tag:'sr_ext_actions',body:{}}],handle(){}}}",
      },
    }),
  ).rejects.toThrow('无效的标签订阅');
});
