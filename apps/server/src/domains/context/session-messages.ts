import { renderTemplates } from '../../infrastructure/template-runtime/index.js';
import { sessionTemplateEnvironment } from './stages/render/session-template.js';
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

export type SessionMessageOptions = PromptSource & { input?: SessionInput; activeMaterial?: boolean; signal?: AbortSignal };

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
  function getSessionContext(sessionId: string, options?: { throughEntryId?: string; includeCurrentTurn?: boolean }) {
    return captureSessionContext(readers, sessionId, options);
  }

  function selectMaterials(snapshot: SessionContext, { text, activeMaterial }: { text?: string; activeMaterial?: boolean }) {
    return selectContextMaterials({ ...snapshot, history: projectHistory(snapshot.historyEntries),
      activeMaterial,
      scanMessages: text === undefined || activeMaterial === false ? snapshot.scanMessages : [...snapshot.scanMessages, text],
      userCharacterId: snapshot.session.userCharacterId });
  }

  function templateEnvironment(session: string | SessionContext, input: string) {
    const snapshot = typeof session === 'string' ? getSessionContext(session) : session;
    return sessionTemplateEnvironment(selectMaterials(snapshot, { activeMaterial: false }), input);
  }

  async function renderTemplate(session: string | SessionContext, template: string, { input = template, signal }: {
    input?: string; signal?: AbortSignal;
  } = {}) {
    signal?.throwIfAborted();
    if (!template.includes('<%')) return template;
    const [text] = await renderTemplates({ ...templateEnvironment(session, input),
      nodes: [{ id: 'input', prompt: template }] }, signal);
    return text!;
  }

  async function renderMessages(session: string | SessionContext, explicit: {
    systemPrompt?: string; messages: readonly { role: 'user' | 'assistant'; content: string }[];
  }, { signal }: { signal?: AbortSignal } = {}) {
    signal?.throwIfAborted();
    const messages = [
      ...(explicit.systemPrompt ? [{ role: 'system' as const, content: explicit.systemPrompt }] : []),
      ...explicit.messages,
    ].map(message => ({ ...message, timestamp: 0 }));
    if (!messages.some(message => message.content.includes('<%'))) return messages;
    const environment = templateEnvironment(session, explicit.messages.at(-1)?.content ?? '');
    const texts = await renderTemplates({ ...environment, scope: 'isolated',
      nodes: messages.map((message, index) => ({ id: message.role + '[' + index + ']', prompt: message.content })) }, signal);
    return messages.map((message, index) => ({ ...message, content: texts[index]! }));
  }

  async function prepareSessionMessages(session: string | SessionContext, options: SessionMessageOptions = {}, templateInput?: string) {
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
    const materials = selectMaterials(snapshot, { text: input?.text, activeMaterial: options.activeMaterial });
    let inputText = input?.text ?? '';
    if (input?.entryId !== undefined) {
      const saved = materials.context.history.at(-1);
      if (snapshot.throughEntryId !== input.entryId || saved?.id !== input.entryId || saved.role !== 'user') {
        throw new AppError('INVALID_NARRATIVE_HISTORY');
      }
      inputText = saved.text;
    }

    const environment = sessionTemplateEnvironment(materials, templateInput ?? inputText);
    const loaded = options.systemPrompt === undefined ? await loadMatchedMaterials(snapshot, materials, environment, signal) : [];
    const rendered = await renderContext({ ...snapshot, inputText, inputEntryId: input?.entryId }, materials, loaded, nodes, environment, signal);
    signal?.throwIfAborted();
    return { ...assembleContext(rendered), loadedMaterials: loaded, snapshot, environment };
  }

  async function buildRunUpdateMessages(snapshot: SessionContext, template: string,
    previousRunState: Record<string, unknown>, signal: AbortSignal) {
    const turnInput = projectHistory(snapshot.historyEntries.filter(entry => entry.runId === snapshot.runId && entry.role === 'user'))[0];
    const prepared = await prepareSessionMessages(snapshot, { activeMaterial: false, signal }, turnInput?.text);
    const { data, bodies } = prepared.environment;
    const [instruction] = await renderTemplates({ data: { ...data, previousRunState }, bodies,
      nodes: [{ id: 'runStateUpdate', prompt: template }] }, signal);
    return [...prepared.rows.map(row => row.message), { role: 'user' as const, content: instruction!, timestamp: 0 }];
  }

  async function buildSessionMessages(session: string | SessionContext, options?: SessionMessageOptions) {
    const prepared = await prepareSessionMessages(session, options);
    return prepared.rows.map(row => row.message);
  }

  return { getSessionContext, renderTemplate, renderMessages, prepareSessionMessages, buildSessionMessages, buildRunUpdateMessages };
}

export type ContextService = ReturnType<typeof createContextService>;
export type PreparedSessionMessages = Awaited<ReturnType<ContextService['prepareSessionMessages']>>;
export type SessionMessage = PreparedSessionMessages['rows'][number]['message'];
