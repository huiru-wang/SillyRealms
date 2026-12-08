import React from 'react';
export * from '../../../packages/sr-sdk/src/stage/context';
export const SR={ErrorNotification:({message})=><output>{message}</output>};
export const profile={name:'港湾',modelConfigId:'speech-connection',providerId:'provider',modelId:'model',options:{voiceId:'warm'}};
const plugin={kv:{
  list:async()=>({items:[{key:'profile.harbor',value:profile}]}),
  get:async key=>key==='profile.harbor'?profile:null,
}};
export const useSRPlugin=()=>plugin;
