import { expect, it } from 'vitest';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { LastContext } from './usage.js';
import { createInputMeter } from './input-budget.js';

it('reuses measured input only when the rendered prefix, suffix instructions, tools and model match', () => {
  const input: AgentMessage = {role:'user',content:'开门',timestamp:1};
  const next: AgentMessage = {role:'user',content:'上菜',timestamp:2};
  const rule: AgentMessage = {role:'system',content:'按掌柜视角写',timestamp:0};
  const model = {provider:'deepseek',id:'deepseek-flash'};
  const entries = new Map<AgentMessage,string>([[input,'first'],[next,'next']]);
  const meter = createInputMeter(entries,model);
  const metrics: LastContext = {modelId:model.id,provider:model.provider,inputTokens:7187,cacheReadTokens:0,
    apiModelConfigId:'m',effectiveInputLimit:9999,contextWindowTokens:1_000_000,contextComposition:{systemBytes:0,historyBytes:0,summaryBytes:0},
    baseline:meter.baseline([input,rule])};
  const projected = [input,next,rule];
  expect(meter.estimate(projected,metrics)).toBe(7187 + meter.size(next));
  expect(meter.estimate([input,next,{...rule,content:'新规则'}],metrics)).toBeLessThan(100);
  expect(meter.estimate([input,next,{...rule,toolsAdded:[{name:'test',description:'',parameters:{type:'object',properties:{}}}]}],metrics)).toBeLessThan(100);
  expect(createInputMeter(entries,{...model,id:'another'}).estimate(projected,metrics)).toBeLessThan(100);
});
