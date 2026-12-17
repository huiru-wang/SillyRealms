import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxThinking, fauxToolCall, type FauxResponseFactory } from '@earendil-works/pi-ai';

export function stageTestProvider(literalBlocks: string, materialId='tower') {
  const provider = fauxProvider({ provider: 'test', models: [{id: 'story'}, {id: 'second-story'}],
    tokenSize: { min: 512, max: 512 } });
  const models = createModels();
  models.setProvider(provider.provider);
  const calls: string[] = [];
  const prompts: string[] = [];
  const replies = [
    fauxAssistantMessage('门后传来脚步声', {stopReason: 'length'}),
    fauxAssistantMessage([fauxThinking('查账'), fauxText('她查了查账本。'), fauxToolCall('read_materials', {ids: [materialId]})], {stopReason: 'toolUse'}),
    fauxAssistantMessage([fauxThinking('翻页'), fauxText('门后传来脚步声' + literalBlocks)]),
    fauxAssistantMessage('["招呼客人","端菜","切葱","擦桌"]'),
    fauxAssistantMessage('我给客人倒杯茶。'),
  ];
  provider.setResponses(replies.map((reply): FauxResponseFactory => (ctx, _options, _state, model) => {
    prompts.push(JSON.stringify(ctx));
    calls.push(model.id);
    return reply;
  }));
  return { models, calls, prompts };
}
