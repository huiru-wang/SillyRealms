import { doubao } from './doubao.js';
import { elevenlabs } from './elevenlabs.js';
import { fish } from './fish-audio.js';
import { minimax } from './minimax-cn.js';
import { xiaomi } from './xiaomi.js';

const providers = [
  { id: 'minimax-cn', name: 'MiniMax 国内', models: minimax },
  { id: 'fish-audio', name: 'Fish Audio', models: fish },
  { id: 'elevenlabs', name: 'ElevenLabs', models: elevenlabs },
  { id: 'xiaomi', name: '小米 MiMo', models: xiaomi },
  { id: 'doubao', name: '豆包语音', models: doubao },
];
export function listTtsModels() {
  return providers.map(({ id, name, models }) => ({ id, name, models: models.map((model) => ({ id: model.id })) }));
}
export function getTtsModel(providerId: string, modelId: string) {
  return providers.find((provider) => provider.id === providerId)?.models.find((model) => model.id === modelId);
}
