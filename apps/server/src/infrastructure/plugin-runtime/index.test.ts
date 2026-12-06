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
  const zip = await readFile(new URL('../../../../../data/initial/plugins/action-suggestions-2.0.0.zip', import.meta.url));
  const staged = await stageArchive(directory, zip);
  const pkg = readPlugin(staged.sourceRoot, staged.id);
  const job = { main: pkg.manifest.main!, sources: pkg.sources };
  expect(await executePlugin(job)).toEqual([
    { name: 'plugin:installed' },
    { name: 'context:afterRender' },
    { name: 'output.afterGenerate' },
  ]);
  const calls: unknown[] = [];
  expect(
    await executePlugin(
      {
        ...job,
        hook: 'output.afterGenerate',
        execution: { kind: 'narrative' as const, sessionId: 's', latestRunId: 'r', executionId: 'a', mode: 'model', input: null },
        input: { text: '正文<sr_ext_actions>broken</sr_ext_actions><sr_ext_actions a="b">["尝一口",3,""]</sr_ext_actions>' },
      },
      (op, args) => {
        calls.push([op, args]);
      },
    ),
  ).toBeUndefined();
  expect(calls).toEqual([
    ['kv.get', ['maxItems']],
    ['runData.save', [{ items: ['尝一口'] }]],
    ['events.emit', ['actions.ready', { items: ['尝一口'] }]],
  ]);
});

it('loads package-relative ES modules and starts each hook with fresh module state', async () => {
  const job = {
    main: 'main.js',
    sources: {
      'main.js':
        "import {next} from './lib/counter.js'; export default {'context:afterRender':{handle:()=>({edits:[next()]})}}",
      'lib/counter.js': 'let count=0; export const next=()=>++count',
    },
    hook: 'context:afterRender',
    input: { nodes: [] },
    execution: { kind: 'narrative' as const, sessionId: 's', latestRunId: 'r', executionId: 'a', mode: 'model' as const, input: null },
  };
  for (let i = 0; i < 2; i++) expect(await executePlugin(job)).toEqual({ edits: [1] });
});
it('rejects unsupported subscription fields during registration', async () => {
  await expect(
    executePlugin({
      main: 'main.js',
      sources: {
        'main.js': "export default {'run:afterGenerate':{match:[{tag:'sr_ext_actions',body:{}}],handle(){}}}",
      },
    }),
  ).rejects.toThrow('无效的 Hook run:afterGenerate');
});

it.each(["match: []", "sources: []", "sources: ['unknown']", "sources: ['plugin','plugin']"])(
  'rejects invalid output subscription %s', async field => {
    await expect(executePlugin({main:'main.js',sources:{'main.js':
      "export default {'output.afterGenerate': {" + field + ", handle(){}}}"}})).rejects.toThrow();
  });
