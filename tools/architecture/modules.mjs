// Targets are public entry points relative to the destination owner.
export const server = 'apps/server/src/';
const web='apps/web/src/';
const webTypes={contracts:['frame','stage','session-events','type:session','type:deployment','type:agent-ui','type:stream']};
const controls={
  'controls/appearance':['index','reading-style'],
  'controls/management':['ManagementData','data','cover-mosaic','SessionActionDialog'],
};
const pages=Object.fromEntries(['worlds','session','models','presets','plugins','settings'].map(n=>['pages/'+n,['index']]));
const presentation=[
  'index','app/ui','asset-context','random-id','resource-url','theme-contract','locale',
  'i18n/stage-error','i18n/instance','i18n/errors','i18n/format','markdown/default.css','world-document/render','world-document/publication-link',
  ...['business','buttons','components','globals','reset','tokens','Sessions.module'].map(name=>'styles/'+name+'.css'),
  ...['Button','ConfirmDeleteDialog','Field','InfoHelp','Loading','Menu','Modal','Notifications','PageHeader','Range','Select',
    'SelectField','SidebarToggle','Switch','TemplateEditor/TemplateEditor.module.css','TemplateEditor/TemplateEditor',
    'TemplateEditor/ejs','WorkspaceItem','focus-navigation','use-anchored-popover','usePresence','lift-sortable','useTabIndicator'].map(name=>'components/ui/'+name)
];
const product={...webTypes,ui:presentation,client:['index','world','plugins','presets','appearance','world-sessions','model-types','preset-editor','request']};
export const modules = [
  {path:'tools/cli',name:'cli',imports:{}},
  {path:'tools/release',name:'release',imports:{}},
  ...['android','desktop'].flatMap(app=>[
    {path:'apps/'+app+'/scripts',name:app+'-build',imports:{}},
    {path:'apps/'+app+'/'+(app==='android'?'runtime':'src'),name:app,imports:{contracts:['native'],main:['index']}},
  ]),
  {path:'apps/desktop/tests',name:'desktop-tests',imports:{main:['index'],desktop:['config','credentials','speech'],contracts:['native']}},
  ...Object.keys(controls).map(name=>({path:web+'host/'+name,name,imports:product})),
  ...Object.keys(pages).map(name=>({path:web+'host/'+name,name,imports:{...product,...controls,stage:['index']}})),
  {path:'distribution',name:'distribution',imports:{plugins:['snapshot']},testImports:{tests:['fixtures/browser','fixtures/model-credentials','fixtures/plugins/index']}},
  {path:'packages/sr-sdk/src',name:'sdk',imports:{contracts:['type:frame','type:stage','type:session','type:agent-ui','type:plugin','session-events','type:stream','type:media']}},
  {path:'apps/web/vite.config.ts',imports:{}},
  {path:web+'ui',name:'ui',imports:{sdk:['markdown'],contracts:['type:frame']}},
  {path:web+'frame',name:'frame',imports:{...webTypes,sdk:['index','runtime'],'ui-compiler':['compiler'],ui:presentation}},
  {path:web+'host/transport',imports:{contracts:['frame','native']}},
  {path:web+'host/client',imports:{...webTypes,contracts:[...webTypes.contracts,'type:trace','type:plugin'],transport:['http','sse']}},
  {path:web+'host/stage',imports:{...product,...controls,contracts:[...webTypes.contracts,'type:trace','type:observation'],transport:['channel','http'],client:[...product.client,'session','agent','sdk','trace']}},
  {path:web+'host/shell',imports:{...product,...pages,...controls,transport:['http']}},
  {path:server+'infra/distribution',name:'infra/distribution',imports:{}},
  {path:server+'api',imports:{contracts:['type:session-events','type:deployment','type:http','type:observation'],trace:['type:index'],threads:['type:index'],'session-runtime':['type:index'],
    settings:['type:index'],models:['type:index'],presets:['type:index'],plugins:['type:index'],appearance:['type:index'],
    'world/read':['type:index'],'world/state':['type:index'],'world/sessions':['type:index'],media:['type:index'],
    'infra/files':['response','package-path','type:assets']}},
  {path:server+'platform/appearance',imports:{}},
  {path:server+'platform/media',imports:{models:['type:index'],contracts:['media','session-events'],'infra/files':['type:assets','package-path']}},
  {path:'packages/sr-plugin-sdk/src',name:'plugin-sdk',imports:{contracts:['type:plugin','type:hooks','type:session','type:stage']}},
  {path:'packages/sr-ui-compiler/src',name:'ui-compiler',imports:{}},
  {path:server+'infra/script',imports:{}},
  {path:server+'platform/skills',imports:{agent:['type:provider'],script:['index']}},
  {path:server+'platform/plugins',testImports:{'infra/sqlite':['connection'],'infra/files':['scratch']},imports:{contracts:['plugin','stage','type:hooks'],presets:['index'],skills:['index'],'infra/sqlite':['type:connection'],
    'infra/files':['package-path','zip'],'ui-compiler':['allowed']}},
  {path:server+'platform/plugin-runtime',imports:{contracts:['type:plugin','type:stage','type:session','type:hooks'],plugins:['type:index'],
    'session-runtime':['type:extension'],agent:['type:provider'],script:['index']}},

  {path:server+'world-provider',imports:{'world/read':['type:index'],'session-runtime':['type:extension'],
    agent:['type:provider','type:history'],contracts:['type:stage','type:session','plugin'],'infra/files':['package-path']}},
  {path:server+'world/content',name:'world/content',imports:{contracts:['stage'],templates:['compiler.d'],'infra/files':['package-path','media-type','zip'],'ui-compiler':['allowed']}},
  {path:server+'world/store',name:'world/store',imports:{'world/content':['type:card','type:state-validation'],'infra/sqlite':['type:connection']}},
  {path:server+'world/state',name:'world/state',imports:{'world/store':['type:index'],'world/content':['state-validation','type:card']}},
  {path:server+'world/read',name:'world/read',imports:{'world/store':['type:index'],'world/content':['index','type:card'],'infra/files':['package-path']}},
  {path:server+'world/library',name:'world/library',imports:{'infra/files':['package-path'],'world/store':['type:index'],'world/content':['index','type:card','release-version'],'world/state':['initial']}},
  {path:server+'world/sessions',name:'world/sessions',imports:{contracts:['plugin'],'world/store':['type:index'],'world/content':['type:card','prompt-template'],
    'world/library':['index'],'world/state':['initial','run'],sessions:['type:index'],threads:['type:index'],settings:['type:index'],models:['type:index'],presets:['type:index']}},

  { path:'packages/contracts/src',name:'contracts',imports:{} },
  { path:server+'platform/sessions',imports:{contracts:['session','agent-ui','type:stage'],'infra/sqlite':['type:connection']} },
  { path:server+'platform/session-runtime',imports:{skills:['index'],contracts:['stage','agent-ui','session-events','type:session','type:hooks','type:observation'],sessions:['index'],
    threads:['type:index'],agent:['index','definition','type:execute','type:hooks','type:history','type:model','type:provider'],
    models:['type:index'],presets:['type:index']} },
  { path: server+'infra/credentials.ts',name:'credentials', imports:{} },
  { path: server+'platform/models', imports:{'infra/files':['validate'],agent:['type:model'],'infra/sqlite':['type:connection'],credentials:['type:']} },
  { path: server+'platform/presets', testImports:{'infra/sqlite':['connection'],'infra/files':['scratch']}, imports:{contracts:['plugin'],agent:['definition'],'infra/sqlite':['type:connection']} },
  { path: server+'platform/settings', imports:{'infra/sqlite':['type:connection']} },
  { path: server+'platform/threads', imports:{contracts:['type:session-events'],agent:['type:history'],'infra/sqlite':['type:connection']},
    testImports:{'infra/sqlite':['connection'],'infra/files':['scratch']} },
  { path: server+'platform/agent', imports:{contracts:['type:observation'],templates:['index','compiler.d']} },
  { path: server+'platform/trace', imports:{contracts:['type:observation','type:trace'],'infra/sqlite':['connection']} },
  { path: server+'infra/templates', imports:{} },
  { path: server+'main', testImports:{plugins:['index'],'plugin-runtime':['index'],'world-provider':['index'],'world/sessions':['index','list'],'world/store':['index'],'world/state':['index'],'world/read':['index'],'world/content':['index'],'world/library':['index'],agent:['index'],threads:['index'],models:['index'],presets:['index'],settings:['index'],sessions:['index'],'session-runtime':['index']}, imports: {
    'infra/files':['scratch','assets','staging'], 'infra/sqlite':['connection','application'],'infra/distribution':['index'],credentials:[''],contracts:['native'],
    trace:['index'],api:['routes/traces','app','access','binding','response','subscriptions','routes/session-providers','routes/agent','routes/threads','routes/world-state',
      'routes/worlds','routes/preferences','routes/plugins','routes/appearance','routes/media'],
    plugins:['index'],'plugin-runtime':['index'],'world-provider':['index'],'world/sessions':['index'],'world/store':['index'],
    'world/state':['index'],'world/read':['index'],media:['index'],appearance:['index'],threads:['index'],
    models:['index'],presets:['index'],settings:['index'],sessions:['index'],'session-runtime':['index']} },
  { path: server+'infra/files', name:'infra/files', imports:{} },
  { path: server+'infra/sqlite', name:'infra/sqlite', imports:{} },
  { path:'tests', imports:{contracts:['session-events','native','type:plugin'],main:['testing/index','index']} },
  { path:'tools/architecture', name:'architecture', imports:{} },
  { path:'eslint.config.mjs', imports:{architecture:['modules']} },
];

export const sqliteRoot = server+'infra/sqlite';
export const isTest = path => /(^tests\/|\/testing\/|\.test\.)/.test(path);
export const ignored = ['node_modules','dist','coverage','.git','.pnpm-store','.vite'];

export const tables = {
  [server+'platform/trace']:['trace_executions','trace_nodes','trace_payloads','trace_payload_chunks'],
  [server+'platform/plugins']:['plugins','plugin_data'],
  [server+'world/store']:['worlds','world_sessions','tags','world_tags'],
  [server+'platform/sessions']:['sessions'],
  [server+'platform/models']:['api_model_configs'],
  [server+'platform/presets']:['agent_definitions'],
  [server+'platform/settings']:['app_settings'],
  [server+'platform/threads/store']:['threads','runs','entries','run_data'],
};
