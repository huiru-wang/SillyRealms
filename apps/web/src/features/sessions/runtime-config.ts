import type {StageSessionConfig} from '@sillyrealms/sdk';

function identifier(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value === value.trim();
}

// This is the complete allowlist for both HTTP details and the isolated stage port.
export function isStageSessionConfig(value: unknown): value is StageSessionConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 5) return false;
  const {agentId, openingId, apiModelConfigId, thinkingLevel, fontSize} = value as StageSessionConfig;
  return identifier(agentId) && identifier(openingId) && (apiModelConfigId === null || identifier(apiModelConfigId))
    && (thinkingLevel === null || ['off','minimal','low','medium','high','xhigh','max'].includes(thinkingLevel))
    && Number.isInteger(fontSize) && fontSize >= 13 && fontSize <= 21;
}
