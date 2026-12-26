import {expect,it} from 'vitest';
import {formatPercent,ratio} from '../ui/i18n/format.js';
import {usageStats} from './session-usage.js';

const usage={inputTokens:10,outputTokens:2,cacheReadTokens:6,cacheWriteTokens:0,totalTokens:12,complete:true};
it('separates input, cache reads, writes and output without double counting',()=>{
  for(const n of [1,2,3]){
    const stats=usageStats({...usage,inputTokens:10*n,outputTokens:2*n,totalTokens:12*n});
    expect(stats.hit).toBe(6/(10*n));
    expect(stats.total).toBe(12*n);
    expect(stats.parts.map(item=>item.value)).toEqual([10*n-6,6,2*n]);
  }
  expect(usageStats({...usage,cacheWriteTokens:3}).parts.map(item=>item.value)).toEqual([1,6,3,2]);
  expect(usageStats({...usage,cacheReadTokens:0}).hit).toBe(0);
  expect(usageStats({...usage,inputTokens:0}).hit).toBeNull();
  expect(usageStats({...usage,complete:false}).hit).toBeNull();
  expect(usageStats({...usage,complete:false},true).hit).toBe(0.6);
});

it('preserves old snapshot limits without guessing totals or cache hits',()=>{
  const snapshot={inputTokens:35000,maxContextTokens:65535,maxOutputTokens:4096};
  expect(usageStats(snapshot)).toEqual({partial:false,hit:null,total:undefined,parts:[]});
  expect(formatPercent(ratio(snapshot.inputTokens,snapshot.maxContextTokens))).toBe('53.4%');
  expect(formatPercent(ratio(null,65535))).toBe('—');
  expect(usageStats(null).parts).toEqual([]);
});
