export type RunDataScope = { sessionId: string; runId: string; pluginId: string };
export type RunDataChange =
  | { action: 'add'; data: unknown }
  | { action: 'update'; id: string; expectedRevision: number; data: unknown }
  | { action: 'delete'; id: string; expectedRevision: number };
