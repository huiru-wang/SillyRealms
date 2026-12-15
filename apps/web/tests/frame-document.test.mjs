import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {documentLink} from '../src/frame/document-link.ts';
import {isFrameRoot} from '../src/frame/frame-contract.ts';
import {stagePolicy} from '../entry-policy.ts';
import {chrome,runBrowserFixture} from './browser-fixture.mjs';

test('one frame protocol accepts the three mount payloads and rejects missing or obsolete roots',() => {
  const modules = {code:{A:'compiled'},errors:{}};
  const world = {id:'w',name:'Example',characters:[],resources:[]};
  const render = {main:'A',modules,world,imports:[],rules:[],catalogRevision:0,debug:false,assetBaseUrl:null};
  assert.ok(isFrameRoot({kind:'document',content:'',showStyleWarning:false,assetBaseUrl:null}));
  assert.ok(isFrameRoot({kind:'component',entry:'A',modules,world}));
  assert.ok(isFrameRoot({kind:'stage',render,connected:false,runtimeConfig:null}));
  const config={narrativePresetId:'a',apiModelConfigId:null,thinkingLevel:null,fontSize:16,
    narrativePreset:{id:'a',source:null,type:'narrative',name:'A',description:null,revision:1}};
  const accepts=runtimeConfig=>isFrameRoot({kind:'stage',render,connected:true,runtimeConfig});
  assert.ok(accepts(config));
  assert.equal(accepts({...config,credentialRef:'private'}),false);
  assert.equal(accepts({...config,narrativePreset:{...config.narrativePreset,config:{}}}),false);
  assert.equal(accepts({...config,narrativePresetId:'b'}),false);
  for (const value of [null,{entry:'A',modules},{kind:'document',content:3},{kind:'component',entry:'A'},
    {kind:'component',entry:'A',modules:{code:[],errors:{}}}, {kind:'stage',render:{...render,imports:null},connected:true,runtimeConfig:null},
    {kind:'stage',render:{main:'A'}},{kind:'plugin-setting',entry:'A',modules}]) assert.equal(isFrameRoot(value),false);
});

test('shared policy allows independent network and media while binding execution to the isolated origin',() => {
  const policy = stagePolicy(['http://localhost:5176']);
  for (const rule of ["connect-src 'self' http: https: ws: wss:","media-src 'self' https: data: blob:",
    "font-src 'self' https:", "frame-src 'none'", "form-action 'none'"]) assert.ok(policy.includes(rule),rule);
});

test('built-in document reflows, filters author content and receives reading styles', {skip:!chrome}, async () => {
  const entry = fileURLToPath(new URL('../../../packages/sr-sdk/test/document-theme.tsx',import.meta.url));
  await runBrowserFixture(entry,{define:{'process.env.NODE_ENV':'"production"'}});
});

test('static document forwards an accepted drawer drag and preserves vertical scrolling until disposal', {skip:!chrome}, async () => {
  const entry = fileURLToPath(new URL('./document-touch-fixture.ts',import.meta.url));
  await runBrowserFixture(entry);
});

test('document link confirmation resolves against the presenting page and validates its destination',() => {
  const page = 'https://sr.example/worlds/library';
  for (const [input,expected] of [
    ['guide','https://sr.example/worlds/guide'], ['/guide','https://sr.example/guide'],
    ['https://example.org/path','https://example.org/path'], ['mailto:author@example.org','mailto:author@example.org'],
    ['#section',null], ['javascript:alert(1)',null], ['file:///tmp/world',null], ['https://user:pass@example.org',null],
  ]) assert.equal(documentLink(input,page),expected);
});
