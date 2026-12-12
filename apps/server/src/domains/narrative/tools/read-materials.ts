import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { LoadedMaterial } from '../../sessions/index.js';
import type { MaterialListing, MaterialReader } from '../../context/index.js';

function declaration(catalog: readonly MaterialListing[]) {
  return {
    name: 'read_materials', label: '读取世界资料',
    description: '按 ID 读取当前世界的角色或世界书正文。需要目录中的设定时，在叙事使用前读取。可以一次读取多条。\n本轮可读目录（每行一条 JSON）：\n'
      + catalog.map(entry => JSON.stringify(entry)).join('\n'),
    parameters: {
      type: 'object', additionalProperties: false, required: ['ids'],
      properties: { ids: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 },
        description: '本轮目录中的条目 ID，按希望阅读的顺序填写。' } },
    },
    outputSchema: {
      type: 'object', additionalProperties: false, required: ['items'], properties: {
        items: { type: 'array', items: { oneOf: [
          { type: 'object', additionalProperties: false, required: ['id','status','content'],
            properties: { id: {type:'string'}, status: {const:'ok'}, content: {type:'string'} } },
          { type: 'object', additionalProperties: false, required: ['id','status'],
            properties: { id: {type:'string'}, status: {const:'unavailable'} } },
        ] } },
      },
    },
  };
}

export function materialTools(reader: MaterialReader): AgentTool<object, LoadedMaterial[]>[] {
  if (!reader.catalog.length) return [];
  return [{ ...declaration(reader.catalog), async execute(_id, params, signal) {
    const { ids } = params as { ids: string[] }; // Pi validates arguments against parameters.
    const reads = await reader.read(ids, signal);
    type ResultItem = { id: string; status: 'ok'; content: string } | { id: string; status: 'unavailable' };
    const items = reads.map<ResultItem>(item => item.material
      ? { id: item.id, status: 'ok', content: item.content }
      : { id: item.id, status: 'unavailable' });
    return {
      content: reads.map(item => ({ type: 'text', text: item.material?.text ?? JSON.stringify({ id: item.id, status: 'unavailable' }) })),
      details: reads.flatMap(item => item.material ?? []),
      structuredContent: { items },
    };
  } }];
}
