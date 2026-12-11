export type ContextStrategy = 'rolling_summary' | 'sliding_window';
export type PresetRole = 'system' | 'user' | 'assistant';
export type PromptNode = {
  id: string;
  name: string;
  kind: 'system' | 'custom';
  role: PresetRole;
  prompt: string;
  enabled: boolean;
};
export type PresetNode = PromptNode | { id: 'context'; kind: 'context' };
export type PresetType = 'narrative';
export type WebPreset = {
  id: string;
  type: PresetType;
  name: string;
  description: string;
  contextStrategy: ContextStrategy;
  maxContextTokens: number;
  maxOutputTokens: number;
  summaryPrompt: string;
  nodes: PresetNode[];
  revision: number;
};

type PresetMetadata={id:string;type:PresetType;name:string;description:string|null;revision:number;createdAt:number;updatedAt:number};
export type PresetSummary=PresetMetadata;
export type PresetInput={
  type:PresetType;name:string;description:string|null;
  config:{schemaVersion:6;nodes:PresetNode[];contextStrategy:{strategy:ContextStrategy;maxContextTokens:number;maxOutputTokens:number;summaryPrompt:string}};
};
export type PresetDetail=PresetMetadata & PresetInput;
