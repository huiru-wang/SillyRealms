import type { ModelReader, ModelThinkingReader } from '../domains/models/index.js';
import type { AgentRegistry } from '../module/agent/definitions.js';
import type { SessionReader } from '../domains/sessions/index.js';
import type { WorldReader } from '../domains/worlds/index.js';

/** Compile-time contracts only; this function is never executed. */
export function readerContracts(world: WorldReader, session: SessionReader, agents: Pick<AgentRegistry, 'require'>, model: ModelReader, catalog: ModelThinkingReader): void {
  world.getState('world');
  world.require('world');
  session.get('session');
  session.require('session');
  session.getState('session');
  // @ts-expect-error Thread owns conversation history.
  session.getEntry('session', 'entry');
  // @ts-expect-error Run state reads have been removed.
  session.getRunState('session', 'run');
  agents.require('agent');
  model.require('model');
  catalog.thinkingLevels('provider', 'model');
  // @ts-expect-error The session capability reader cannot resolve a full chat model.
  catalog.requireChat('provider', 'model');

  // @ts-expect-error A WorldReader cannot persist state.
  world.setState('world', {});
  // @ts-expect-error A WorldReader cannot delete worlds or their files.
  world.delete('world');
  // @ts-expect-error A SessionReader cannot persist session state.
  session.setState('session', {});
  // @ts-expect-error A SessionReader cannot persist run state.
  session.setRunState('session', 'run', null);
  // @ts-expect-error A SessionReader cannot settle abandoned runs.
  session.recoverInterruptedRuns();
  // @ts-expect-error A SessionReader cannot delete a session.
  session.delete('session');
  // @ts-expect-error A reader cannot install agents.
  agents.register({});
  // @ts-expect-error A reader cannot register providers.
  agents.registerProvider({});
  // @ts-expect-error A ModelReader cannot change connection metadata.
  model.update('model', { name: 'Changed' });
  // @ts-expect-error A ModelReader cannot delete a model.
  model.delete('model');
}
