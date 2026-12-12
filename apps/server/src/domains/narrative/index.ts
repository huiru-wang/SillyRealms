import { createTurnExecutor } from './execute.js';
import { createRunCommands, type NarrativeDependencies } from './runs.js';

export { createAgent } from '../../module/agent/index.js';

export function createNarrative(dependencies: NarrativeDependencies) {
  return { run: createTurnExecutor(dependencies.context, dependencies.createAgent), ...createRunCommands(dependencies) };
}
export type Narrative = ReturnType<typeof createNarrative>;
