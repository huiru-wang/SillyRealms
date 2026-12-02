import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {mkdtempSync,readdirSync,rmSync,symlinkSync,unlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {errorHandler} from '../http/response.js';
import {MarkdownStyles} from '../modules/markdown-styles/service.js';
import {createMarkdownStyleRoutes} from './markdown-styles.js';
import {compileReadingStyle,maxReadingStyleBytes} from '@sillyrealms/sdk/reading-style';

describe('Markdown reading styles', () => {
  let root: string, service: MarkdownStyles;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(),'sr-reading-'));
    service = new MarkdownStyles(root);
  });
  afterEach(() => rmSync(root,{recursive:true,force:true}));
  it('imports through multipart, lists a single stable item and reads the same file on restart',async () => {
    const api = createMarkdownStyleRoutes(service);
    api.onError(errorHandler);
    const css = 'blockquote > p,em { color:var(--reading-text); line-height:1.8 }';
    const form = new FormData();
    form.append('file',new File([css],'夜读.css'));
    const requests = await Promise.all([1,2].map(()=>api.request('/import',{method:'POST',body:form})));
    expect(requests.map(response=>response.status)).toEqual([200,200]);
    const {data:file} = await requests[0]!.json();
    expect(file).toMatchObject({id:'夜读',name:'夜读',source:css});
    expect((await (await api.request('/')).json()).data.items).toEqual([{id:'夜读',name:'夜读',version:file.version}]);
    expect(new MarkdownStyles(root).read('夜读')).toEqual(file);
    expect((await (await api.request('/'+encodeURIComponent('夜读'))).json()).data).toEqual(file);
    expect(()=>service.import('夜读.css',Buffer.from('p{color:red}'))).toThrow('RESOURCE_CONFLICT');
    expect(readdirSync(join(root,'themes','markdown'))).toEqual(['夜读.css']);
  });
  it('discovers manual files, reports invalid entries independently and detects removal',() => {
    expect(service.list()).toEqual({items:[],invalid:[]});
    const dir = join(root,'themes','markdown');
    writeFileSync(join(dir,'Paper.css'),'p{color:brown}');
    writeFileSync(join(dir,'broken.css'),'p {');
    symlinkSync(join(dir,'Paper.css'),join(dir,'link.css'));
    expect(service.list().items.map(item=>item.id)).toEqual(['paper']);
    expect(service.list().invalid.map(item=>item.file)).toEqual(['broken.css','link.css']);
    expect(()=>service.import('PAPER.CSS',Buffer.from('p{color:red}'))).toThrow('RESOURCE_CONFLICT');
    expect(()=>service.read('../Paper')).toThrow('NOT_FOUND');
    unlinkSync(join(dir,'Paper.css'));
    expect(()=>service.read('paper')).toThrow('NOT_FOUND');
  });
  it('rejects invalid uploads before publishing',() => {
    for(const name of ['../a.css','Default.CSS','a.txt','a:b.css']) expect(()=>service.import(name,Buffer.alloc(0))).toThrow();
    expect(()=>service.import('a.css',Buffer.alloc(maxReadingStyleBytes+1))).toThrow('PAYLOAD_TOO_LARGE');
    expect(()=>service.import('a.css',Buffer.from([255]))).toThrow('UTF-8');
    expect(()=>service.import('a.css',Buffer.from('p { position:fixed }'))).toThrow('CSS 1:');
    expect(service.list().items).toEqual([]);
  });
  it('compiles supported typography, binds scheme to SR, limits selectors and reports unsupported CSS',() => {
    const css = compileReadingStyle('@media (prefers-color-scheme: dark){ .sr-markdown > blockquote p:first-child {border-inline-start:2px solid var(--reading-border)} }');
    expect(css).toContain(':root[data-theme="dark"] .sr-markdown > blockquote p:first-child');
    expect(css).toContain(':not([data-sr-slot], [data-sr-slot] *)');
    expect(compileReadingStyle('@media(max-width:480px){pre code {font-family:"宋体", serif}}')).toContain('@media (max-width:480px)');
    for (const source of ['body p{color:red}','p, button{color:blue}','p{background-color:url(test)}','p{color:var(--other)}','@import "local.css";','p{color:red!important}'])
      expect(()=>compileReadingStyle(source)).toThrow('CSS 1:');
  });
});
