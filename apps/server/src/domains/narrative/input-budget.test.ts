import { expect, it } from 'vitest';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { RequestMetrics } from '../sessions/index.js';
import { createInputMeter } from './input-budget.js';

it('reuses measured input only when the rendered prefix, suffix instructions, tools and model match', () => {
  const input: AgentMessage = {role:'user',content:'开门',timestamp:1};
  const next: AgentMessage = {role:'user',content:'上菜',timestamp:2};
  const rule: AgentMessage = {role:'system',content:'按掌柜视角写',timestamp:0};
  const model = {provider:'deepseek',id:'deepseek-flash'};
  const entries = new Map<AgentMessage,string>([[input,'first'],[next,'next']]);
  const meter = createInputMeter(entries,model);
  const metrics: RequestMetrics = {requests:[{requestId:'r',modelId:model.id,provider:model.provider,
    usage:{inputTokens:7187,outputTokens:0,totalTokens:7187,cacheReadTokens:0,cacheWriteTokens:0}}],
    context:{requestId:'r',apiModelConfigId:'m',contextWindowTokens:1_000_000,contextComposition:{systemBytes:0,historyBytes:0,summaryBytes:0},
      baseline:meter.baseline([input,rule])}};
  const projected = [input,next,rule];
  expect(meter.estimate(projected,metrics)).toBe(7187 + meter.size(next));
  expect(meter.estimate([input,next,{...rule,content:'新规则'}],metrics)).toBeLessThan(100);
  expect(meter.estimate([input,next,{...rule,toolsAdded:[{name:'test',description:'',parameters:{type:'object',properties:{}}}]}],metrics)).toBeLessThan(100);
  expect(createInputMeter(entries,{...model,id:'another'}).estimate(projected,metrics)).toBeLessThan(100);
});
