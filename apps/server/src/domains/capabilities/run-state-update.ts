import { agentDefaultTimeoutMs } from '@sillyrealms/sdk/agent-contract';
import { statePathParts, StateValidationError, type Json, type StateSchema } from '@sillyrealms/sdk/state-validation';
import { AppError } from '../../platform/errors.js';
import type { JsonObject } from '../../infrastructure/database/connection.js';
import type { TransactionRunner } from '../../infrastructure/database/transaction.js';
import type { EventHub } from '../../infrastructure/events/event-hub.js';
import type { ContextService } from '../context/index.js';
import type { PresetReader } from '../presets/index.js';
import type { SessionService } from '../sessions/index.js';
import type { StateService } from '../state/index.js';
import type { RunAgent } from './agent.js';

const instruction = `Update the run state for the narrative turn that just ended. Start from the previous run state below. Follow the author's rules and numeric bounds for each field. Keep field names and story values in their original language.

Use facts established in this turn's completed narrative or confirmed tool results. A request, intention, promise, or hypothetical event alone does not establish a change. If the previous value already reflects an event, do not apply it again.

Return only a JSON array. Each item must include "path" and "value". Use the final JSON value, not an increment or an instruction. You may include "reason" as a short string citing an observed fact; you may omit it or use "". Return [] if nothing changed.

A path starts with an existing root name. Use .key for an object property and [index] for an existing array element, counting from zero. Combine these forms as needed. Use concrete indexes in output even when an author rule uses [] to describe all elements. To change an array's length, replace the existing array with its final contents. Report each change once; do not also update its parent.

Example output (use only paths from the actual previous run state):
[
  {"path":"coins","value":7,"reason":"Three coins were paid."},
  {"path":"clock.period","value":"noon"},
  {"path":"lamps[1]","value":"on"},
  {"path":"inn.rooms[0].guests","value":["Lin","Mei"]},
  {"path":"hall.seating.grid[1][0]","value":"occupied"}
]

Previous run state:
<%- yaml(previousRunState) %>`;

type Dependencies = {
  sessions: SessionService; state: StateService; presets: Pick<PresetReader, 'require'>;
  context: ContextService; events: EventHub; transaction: TransactionRunner; runAgent: RunAgent;
};

type Update = { path: string; value: Json };
function parseUpdates(text: string): Update[] {
  const array: unknown = JSON.parse(text);
  if (!Array.isArray(array)) throw new Error('Expected a run state update array');
  return array.filter((item): item is Update => item !== null && typeof item === 'object' &&
    typeof item.path === 'string' && Object.hasOwn(item, 'value') &&
    (item.reason === undefined || typeof item.reason === 'string') &&
    Object.keys(item).every(key => key === 'path' || key === 'value' || key === 'reason'));
}

export function subscribeRunStateUpdates({ sessions, state, presets, context, events, transaction, runAgent }: Dependencies) {
  const closing = new AbortController();

  async function update(sessionId: string, runId: string, tipEntryId: string) {
    const previous = sessions.previousRunState(sessionId, runId);
    if (!previous?.length) return;
    const snapshot = context.getSessionContext(sessionId, { throughEntryId: tipEntryId, includeCurrentTurn: true });
    if (snapshot.runId !== runId) return;
    const definitions = (snapshot.world.stateDefinition as StateSchema | null)?.run ?? [];
    const previousValues: JsonObject = Object.create(null);
    for (const { path, value } of state.selectPaths(previous)) {
      if (value !== undefined) previousValues[path] = value;
    }
    const previousRunState = Object.fromEntries(definitions.filter(field => Object.hasOwn(previousValues, field.id))
      .map(({ id, rules, min, max }) => [id, { value: previousValues[id], rules, min, max }]));
    if (!Object.keys(previousRunState).length) return;

    const preset = presets.require(snapshot.defaultPresetId, 'narrative');
    const signal = AbortSignal.any([closing.signal, AbortSignal.timeout(agentDefaultTimeoutMs)]);
    const result = await runAgent(sessionId, { kind: 'system' }, {
      context: { kind: 'session', input: instruction }, options: { maxOutputTokens: preset.config.contextStrategy.maxOutputTokens },
    }, signal, undefined, { snapshot, previousRunState });
    if (result.finishReason !== 'stop' || signal.aborted) return;
    const updates = parseUpdates(result.text);
    if (!updates.length) return;
    const changed = transaction(() => {
      let values = state.requireRun(sessionId, runId);
      const accepted: Update[] = [];
      for (const { path, value } of updates) {
        const parts = statePathParts(path);
        if (!parts || !Object.hasOwn(previousRunState, parts[0])) continue;
        if (accepted.some(other => overlaps(path, other.path))) continue;
        try {
          if (state.selectPaths(previousValues, [path])[0]?.value === undefined) continue;
          const patch = state.prepareRunPatch(values, snapshot.world.stateDefinition, { path, value });
          if (!patch.changed || !patch.snapshot) continue;
          values = patch.snapshot;
          accepted.push({ path, value });
        } catch (error) {
          if (!(error instanceof StateValidationError) && !(error instanceof AppError && error.code === 'INVALID_REQUEST')) throw error;
        }
      }
      if (accepted.length) sessions.saveCompletedRunState(sessionId, runId, values);
      return accepted;
    });
    for (const change of changed) events.publish(sessionId, {
      event: 'state.changed', data: { scope: 'run', runId, ...change },
    });
  }

  const off = events.subscribeByName('run.state_update.requested', ({ data }) => {
    const { sessionId, runId, tipEntryId } = data;
    if (typeof sessionId !== 'string' || typeof runId !== 'string' || typeof tipEntryId !== 'string') return;
    void Promise.resolve().then(() => {
      if (!closing.signal.aborted) return update(sessionId, runId, tipEntryId);
    }).catch(error => {
      if (!closing.signal.aborted) console.warn('Run state update failed', { sessionId, runId, error });
    });
  });
  return () => { off(); closing.abort('server_shutdown'); };
}

function overlaps(a: string, b: string) {
  return a === b || a.startsWith(b + '.') || a.startsWith(b + '[') || b.startsWith(a + '.') || b.startsWith(a + '[');
}
