import { z } from 'zod';
import type { SRToolDefinition } from '../../../agent/index.js';
import { materialRefSchema, toolLabel, type MaterialRef } from '../../../../shared/transcript.js';
import type { MaterialListing } from '../context/materials.js';
import type { SRToolContext } from './context.js';

export const worldMaterialTool = {id:'read_materials'} as const;

const input = z.strictObject({ ids: z.array(z.string().min(1)).min(1).describe('本轮目录中的条目 ID，按希望阅读的顺序填写。') });
const output = z.strictObject({ items: z.array(z.discriminatedUnion('status', [
  z.strictObject({ id: z.string(), status: z.literal('ok'), content: z.string().min(1) }),
  z.strictObject({ id: z.string(), status: z.literal('unavailable') }),
])) });

function declaration(catalog: readonly MaterialListing[]) {
  return {
    name: worldMaterialTool.id, label: toolLabel(worldMaterialTool.id),
    description: '按 ID 读取当前世界的角色或世界书正文。需要目录中的设定时，在叙事使用前读取。可以一次读取多条。\n本轮可读目录（每行一条 JSON）：\n'
      + catalog.map(entry => JSON.stringify(entry)).join('\n'),
    parameters: z.toJSONSchema(input, { target: 'draft-7' }),
    outputSchema: z.toJSONSchema(output, { target: 'draft-7' }),
  };
}

export function readMaterialsDefinition(catalog: readonly MaterialListing[]):
  SRToolDefinition<object, MaterialRef[], SRToolContext> {
  const declarationForRun = declaration(catalog);
  const allowed = new Map(catalog.map(item => [item.id, item.kind]));
  return {
    ...declarationForRun,
    errorDetails: () => [],
    async execute(_id, params, signal, _onUpdate, ctx) {
      if (ctx.materials.catalog !== catalog || !catalog.length) throw new Error('Invalid material catalog');
      const { ids } = input.parse(params);
      const reads = await ctx.materials.read(ids, signal);
      const items = reads.map<z.infer<typeof output>['items'][number]>(item => item.material
        ? { id: item.id, status: 'ok', content: item.content }
        : { id: item.id, status: 'unavailable' });
      return {
        content: reads.map(item => ({ type: 'text', text: item.material?.text ?? JSON.stringify({id:item.id,status:'unavailable'}) })),
        details: reads.flatMap(({material}) => material ? [{kind:material.kind, id:material.id}] : []),
        structuredContent: { items },
      };
    },
    validateResult(result, params) {
      const { ids } = input.parse(params);
      const { items } = output.parse(result.structuredContent);
      const refs = z.array(materialRefSchema).parse(result.details);
      let successful = 0;
      if (items.length !== ids.length || result.content.length !== ids.length) throw new Error('Invalid material count');
      for (const [index, item] of items.entries()) {
        const block = result.content[index];
        if (item.id !== ids[index] || block?.type !== 'text') throw new Error('Invalid material order');
        if (item.status === 'ok') {
          const ref = refs[successful++];
          if (!ref || ref.id !== item.id || allowed.get(item.id) !== ref.kind || !block.text.endsWith('\n' + item.content))
            throw new Error('Invalid material snapshot');
        } else if (block.text !== JSON.stringify({id:item.id,status:'unavailable'})) throw new Error('Invalid unavailable item');
      }
      if (successful !== refs.length) throw new Error('Invalid references');
    },
    display(result) {
      const count = result.details.length, missing = result.content.length - count;
      return { label: declarationForRun.label, summary: '已读取 ' + count + ' 条' + (missing ? '，' + missing + ' 条不可用' : '') };
    },
  };
}
