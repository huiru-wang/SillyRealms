import {installZip} from '../fixtures/plugins/index.js';
import {it,expect} from 'vitest';
import {author} from '../fixtures/extensions/index.js';
import {browser} from '../fixtures/browser.js';
import {demo} from '../fixtures/extensions/skill-demo.mjs';
import {standard} from '../fixtures/model-credentials.js';

it('passes explicit, empty and automatic skill selections through the SDK and frame',async()=>{
  const owner='studio/novel',agentId='plugin:studio/novel#story';
  const path='/skills/studio/novel/vn-director/scripts/validate.js';
  const {call,setup,enter,frame,model,errors}=await browser([
    {name:'run_skill_script__sr_fb9102d6af88be62bd080882',args:{path,input:{xml:'<vn>Rain</vn>'}}},'ok','ok',
    {name:'run_skill_script__sr_fb9102d6af88be62bd080882',args:{path:'/skills/studio/shop/menu-pricing/scripts/quote.js',input:{item:'tea',count:3}}},'ok'
  ]);
  const {sessionId,runs}=await setup();
  await installZip(call,await demo());
  const source=`import {useState} from 'react'
import {useSRAgent} from '@sillyrealms/sdk'
export default function Director(){
  const agent=useSRAgent(),[state,show]=useState('ready')
  async function direct(){
    const req={agentId:'plugin:studio/novel#story',input:'Render rain'}
    const result=await agent.execute({...req,skills:[{provider:'studio/novel',name:'vn-director'}]})
    await agent.execute({...req,skills:[]})
    await agent.execute({agentId:'plugin:studio/shop#story',input:'Price three teas'})
    show(result.text)
  }
  return <button onClick={direct}>VN {state}</button>
}`;
  const files={
    'components/Director.tsx':source,
    'skills/vn-director/SKILL.md':'---\ndescription: Render a VN scene.\ndisable-model-invocation: true\n---\nValidate the scene with scripts/validate.js.',
    'skills/vn-director/scripts/validate.js':'({run({xml}){return {valid:xml.startsWith("<vn>")&&xml.endsWith("</vn>")}}})'
  };
  const preset={...standard,id:'story',context:{maxContextTokens:65536,maxOutputTokens:8192}};
  const ui={components:[{id:'Director',path:'components/Director.tsx'}],
    slots:[{id:'director',name:'VN',slot:'header',component:'Director'}]};
  await installZip(call,await author(owner,undefined,'',files,preset,ui));
  const before=await call(runs);
  await enter(sessionId);
  await frame.getByText('VN ready').click();
  await frame.getByText('VN Okay').waitFor();
  expect(model.requests).toHaveLength(5);
  expect(JSON.stringify(model.requests[0]!.payload.messages)).toContain('Validate the scene');
  expect(JSON.stringify(model.requests[1]!.payload.messages)).toContain('valid');
  expect(model.requests[2]!.payload.tools??[]).toEqual([]);
  expect(JSON.stringify(model.requests[2]!.payload.messages)).not.toContain('Validate the scene');
  expect(JSON.stringify(model.requests[4]!.payload.messages)).toContain('total');
  expect(await call(runs)).toEqual(before);
  expect((await call('/agent-definitions/items/'+encodeURIComponent(agentId))).source).toBe(owner);
  expect(errors).toEqual([]);
},40000);
