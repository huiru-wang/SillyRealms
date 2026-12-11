import type { ModelDelta, ModelFinishReason, ModelInfo, ModelMessage, ModelOptions, ModelSnapshot } from '../../infrastructure/model/client.js';
import type { ModelCallMetrics } from '../../infrastructure/model/collect.js';
import type { NarrativeStopReason } from '../../shared/turn-outcome.js';

export type NarrativeBodyResult = {
  snapshot: ModelSnapshot;
  metrics: ModelCallMetrics | null;
  finishReason?: ModelFinishReason;
  stopReason?: NarrativeStopReason;
  attempted: boolean;
  receivedDelta: boolean;
  receivedTerminal: boolean;
};

export type NarrativeExecutor = (model: ModelInfo, messages: readonly ModelMessage[], options: ModelOptions,
  onDelta: (delta: Omit<ModelDelta, 'role'>) => void) => Promise<NarrativeBodyResult>;
