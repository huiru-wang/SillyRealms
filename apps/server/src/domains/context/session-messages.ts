import { AppError } from '../../platform/errors.js';
import type { PresetNode, PresetReader } from '../presets/index.js';
import { loadMatchedMaterials } from './materials.js';
import { selectContextMaterials } from './stages/activation/index.js';
import { getSessionContext as captureSessionContext, type SessionContext, type SessionContextReaders } from './stages/capture/index.js';
import { projectHistory } from './stages/history/index.js';
import { assembleContext } from './stages/assemble/index.js';
import { renderContext } from './stages/render/index.js';

export type SessionInput = { entryId: string; text?: never } | { text: string; entryId?: never };

export type PromptSource =
  | { presetId?: string; systemPrompt?: never }
  | { systemPrompt: string; presetId?: never };

export type SessionMessageOptions = PromptSource & { input?: SessionInput; signal?: AbortSignal };

function promptNodes(presets: Pick<PresetReader, 'require'>, source: PromptSource, defaultPresetId: string): readonly PresetNode[] {
  if (typeof source.systemPrompt === 'string') {
    if (source.presetId !== undefined) throw new AppError('INVALID_REQUEST');
    return [
      { id: 'systemPrompt', name: 'System prompt', kind: 'custom', role: 'system', enabled: true, prompt: source.systemPrompt },
      { id: 'context', kind: 'context' },
    ];
  }
  const presetId = source.presetId ?? defaultPresetId;
  if (!presetId) throw new AppError('INVALID_REQUEST');
  return presets.require(presetId, 'narrative').config.nodes;
}

export function createContextService(readers: SessionContextReaders & { presets: Pick<PresetReader, 'require'> }) {
  function getSessionContext(sessionId: string, options?: { throughEntryId?: string }) {
    return captureSessionContext(readers, sessionId, options);
  }

  async function prepareSessionMessages(session: string | SessionContext, options: SessionMessageOptions = {}) {
    const { input, signal } = options;
    signal?.throwIfAborted();
    if (input !== undefined) {
      const value = input.entryId ?? input.text;
      if (typeof value !== 'string' || !value.trim() || (input.entryId !== undefined && input.text !== undefined)) {
        throw new AppError('INVALID_REQUEST');
      }
    }
    const snapshot = typeof session === 'string'
      ? getSessionContext(session, { throughEntryId: input?.entryId })
      : session;
    const nodes = promptNodes(readers.presets, options, snapshot.defaultPresetId);
    const history = projectHistory(snapshot.historyEntries);
    let inputText = input?.text ?? '';
    if (input?.entryId !== undefined) {
      const saved = history.at(-1);
      if (snapshot.throughEntryId !== input.entryId || saved?.id !== input.entryId || saved.role !== 'user') {
        throw new AppError('INVALID_NARRATIVE_HISTORY');
      }
      inputText = saved.text;
    }

    const scanMessages = input?.text !== undefined ? [...snapshot.scanMessages, input.text] : snapshot.scanMessages;
    const materials = selectContextMaterials({ ...snapshot, history, scanMessages, userCharacterId: snapshot.session.userCharacterId });
    const loaded = options.systemPrompt === undefined ? await loadMatchedMaterials(snapshot, materials, signal) : [];
    const rendered = await renderContext({ ...snapshot, inputText, inputEntryId: input?.entryId }, materials, loaded, nodes, signal);
    signal?.throwIfAborted();
    return { ...assembleContext(rendered), loadedMaterials: loaded, snapshot };
  }

  async function buildSessionMessages(session: string | SessionContext, options?: SessionMessageOptions) {
    const prepared = await prepareSessionMessages(session, options);
    return prepared.rows.map(row => row.message);
  }

  return { getSessionContext, prepareSessionMessages, buildSessionMessages };
}

export type ContextService = ReturnType<typeof createContextService>;
export type PreparedSessionMessages = Awaited<ReturnType<ContextService['prepareSessionMessages']>>;
export type SessionMessage = PreparedSessionMessages['rows'][number]['message'];
