import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolve,relative} from 'node:path';
import ts from 'typescript';

const server=resolve('apps/server');
const {config}=ts.readConfigFile(resolve(server,'tsconfig.json'),ts.sys.readFile);
const {options}=ts.parseJsonConfigFileContent(config,ts.sys,server);
const groups=[
  ['agent',['platform/agent'],['platform/threads','platform/sessions','platform/session-runtime','world','platform/plugins']],
  ['session',['platform/session-runtime','platform/threads','platform/sessions'],['world','world-provider','platform/plugins','platform/plugin-runtime']],
  ['world',['world/sessions','world/state','world/read'],['world-provider','platform/session-runtime','platform/plugins']],
  ['plugin',['platform/plugin-runtime','platform/session-runtime','platform/plugins'],['world','world-provider']],
];
for(const [name,entries,forbidden] of groups)test('build independent '+name+' closure',()=>{
  const roots=entries.map(path=>resolve(server,'src',path,'index.ts'));
  const program=ts.createProgram(roots,options);
  const errors=ts.getPreEmitDiagnostics(program);
  assert.deepEqual(errors.map(e=>ts.flattenDiagnosticMessageText(e.messageText,' ')),[]);
  const files=[];
  const output=program.emit(undefined,path=>files.push(relative(options.outDir,path)));
  assert.ok(!output.emitSkipped&&files.length>0);
  for(const prefix of forbidden)assert.deepEqual(files.filter(file=>file.startsWith(prefix+'/')),[]);
  assert.ok(files.every(file=>!file.includes('testing/')&&!file.startsWith('main/')&&!file.startsWith('api/')));
});
