import {ZipFile} from '@sillyrealms/server/testing';
import type {PluginManifest} from '@sillyrealms/contracts/plugin';
import {buffer} from 'node:stream/consumers';

export async function author(id:string,provider:NonNullable<PluginManifest['runtime']>['provider'],code:string,files:Record<string,string>={},agent?:object,ui?:object){
  const zip=new ZipFile(),body=buffer(zip.outputStream);
  const manifest={specVersion:"0.1",id,version:'1.0.0',name:id.split('/')[1]!,
    ui,...code&&{runtime:{entry:'quickjs',path:'runtime/main.js',...provider&&{provider}}},
    ...agent&&{agent:{id:'story',path:'agents/story.json'}}};
  if(agent)zip.addBuffer(Buffer.from(JSON.stringify(agent)),'agents/story.json');
  for(const [key,content] of Object.entries({'manifest.json':JSON.stringify(manifest),...code&&{'runtime/main.js':code},...files}))
    zip.addBuffer(Buffer.from(content),key);
  zip.end();return body;
}
export const tool=(name:string)=>({name,title:name,description:'test '+name});
export const memory=`({provider:{
  async context(scope,ctx){
    let cursor;
    do {
      const page=await ctx.history.page({view:'effective',limit:2,...(cursor?{cursor}:{})});
      if(page.items.some(item=>item.ext_data?.source===scope.providerId&&item.ext_data?.ref_id==='meal'))return [];
      cursor=page.cursor;
    } while(cursor);
    const row=await ctx.pluginData.get({scope:'notes',scopeId:ctx.sessionId,key:'meal'});
    return row?[{content:row.value,retention:'history',ext_data:{source:scope.providerId,ref_id:'meal'}}]:[];
  },
  tools:{async search(_,scope,ctx){
    const row=await ctx.pluginData.get({scope:'notes',scopeId:ctx.sessionId,key:'meal'});
    return {text:row.value,references:[{source:scope.providerId,ref_id:'meal'}]};
  }}
}})`;
export const phone=`({provider:{
  variables(scope){return {contact:scope.target.threadId}},
  tools:{async message(_,scope,ctx){
    const key={scope:'inbox',scopeId:ctx.sessionId,key:scope.target.threadId};
    const row=await ctx.pluginData.set({...key,value:scope.input});
    return {text:'posted '+row.value};
  }}
}})`;
export const status=`import {useEffect,useState} from 'react'
import {useSRAgent,useSRSession,useSRStateAPI} from '@sillyrealms/sdk'
export default function Update(){
 const {events,runData}=useSRSession(),agent=useSRAgent(),state=useSRStateAPI()
 const [text,show]=useState('waiting')
 useEffect(()=>events.subscribe(['run.completed'],async ({data})=>{
  if(data.threadId!=='main')return
  const key={runId:data.runId,key:'hp'}
  if(await runData.get(key))return
  const result=await agent.execute({agentId:'narrative',input:'analyze',providers:[],tools:[]})
  if(result.text!=='Okay')return
  await state.update({scope:'session'},[{path:'hp',value:7}])
  await runData.set({...key,value:7,version:0})
  show('hp '+(await runData.get(key)).value)
 }),[events,agent,runData,state])
 return <output>{text}</output>
}`;
