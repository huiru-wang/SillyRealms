import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, type FauxResponseFactory } from '@earendil-works/pi-ai';

export function stageTestProvider(literalBlocks: string) {
  const provider = fauxProvider({ provider: 'test', models: [{id: 'story'}, {id: 'second-story'}],
    tokenSize: { min: 512, max: 512 } });
  const models = createModels();
  models.setProvider(provider.provider);
  const calls: string[] = [];
  const replies = [
    fauxAssistantMessage('门后传来脚步声', {stopReason: 'length'}),
    fauxAssistantMessage([fauxText('她查了查账本。'), fauxToolCall('read_materials', {ids: ['tower']})], {stopReason: 'toolUse'}),
    fauxAssistantMessage('门后传来脚步声' + literalBlocks),
  ];
  provider.setResponses(replies.map((reply): FauxResponseFactory => (_ctx, _options, _state, model) => {
    calls.push(model.id);
    return reply;
  }));
  return { models, calls };
}
