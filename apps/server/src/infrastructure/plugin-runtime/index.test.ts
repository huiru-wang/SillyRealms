import { expect, it } from 'vitest';
import { executePlugin } from './index.js';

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
