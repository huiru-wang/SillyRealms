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
    expect(readdirSync(join(root,'styles','markdown'))).toEqual(['夜读.css']);
  });
  it('discovers manual files, reports invalid entries independently and detects removal',() => {
    expect(service.list()).toEqual({items:[],invalid:[]});
    const dir = join(root,'styles','markdown');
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
  it('deletes an imported style by its normalized ID and protects the default and adjacent files', async () => {
    const app = createMarkdownStyleRoutes(service).onError(errorHandler);
    const remove = (id: string) => app.request('/' + encodeURIComponent(id), {method:'DELETE'});
    const css = Buffer.from('p{color:brown}');
    const item = service.import('Café.CSS',css);
    service.import('Other.css',css);
    expect((await remove('default')).status).toBe(400);
    expect((await remove('../Other')).status).toBe(404);
    const dir = join(root,'styles','markdown');
    symlinkSync(join(dir,'Other.css'),join(dir,'link.css'));
    expect((await remove('link')).status).toBe(400);
    expect((await remove(item.id)).status).toBe(200);
    expect((await remove(item.id)).status).toBe(404);
    expect(new MarkdownStyles(root).list().items.map(entry=>entry.id)).toEqual(['other']);
    expect(service.import('Café.CSS',css)).toEqual(item);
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
    expect(css).toContain(':root[data-theme="dark"] .sr-markdown[data-sr-reading-root]');
    expect(css).toMatch(/:scope\s*>\s*blockquote p:first-child/);
    expect(css).toContain('to (:is([data-sr-slot],.sr-markdown))');
    expect(compileReadingStyle('@media(max-width:480px){pre code {font-family:"宋体", serif}}')).toContain('@media (max-width:480px)');
    for (const source of ['body p{color:red}','p, button{color:blue}','p{background-color:url(test)}','p{color:var(--other)}','@import "local.css";','p{color:red!important}'])
      expect(()=>compileReadingStyle(source)).toThrow('CSS 1:');
  });
  it('preserves pixel shadows on message roots through both selector compilers', () => {
    const value = '4px 4px 0 var(--md-edge), inset 1px 1px 0 #fffbf2';
    const source = '.sr-markdown[data-md-role]{--md-edge:#795c45;box-shadow:'+value+'}';
    expect(service.import('像素.css',Buffer.from(source)).source).toBe(source);
    for (const root of [undefined, '[data-sr-reading-id="1"]']) {
      const css = compileReadingStyle(source,root);
      expect(css).toContain('[data-md-role]');
      expect(css).toContain('box-shadow:'+value);
    }
    expect(() => compileReadingStyle('p{box-shadow:url(image.png)}')).toThrow('CSS 1:');
  });
  it('imports role styles and accepts bounded typography selectors',() => {
    const source = '.sr-markdown[data-md-role="assistant"] em { font-style:italic }';
    expect(service.import('角色.css',Buffer.from(source)).source).toBe(source);
    const rich = '@media print{p + p::first-letter, :is(em,strong):not(:first-child){--md-gap:.5em;margin-inline:clamp(0px,var(--md-gap, 1em),2em);background-image:linear-gradient(red,blue)}}';
    expect(compileReadingStyle(rich)).toContain('p + p::first-letter');
    for (const selector of ['.sr-markdown + div','.sr-markdown:hover ~ p','[href]','p:has(a)','[data-md-role="other"]','::before','p:not(body)'])
      expect(()=>compileReadingStyle(selector+'{color:red}')).toThrow('CSS 1:');
    for (const decl of ['--md-a:url(a)','color:var(--md-a,url(secret))','background-image:var(--md-a)','font-family:attr(title)','--accent:red'])
      expect(()=>compileReadingStyle('p{'+decl+'}')).toThrow('CSS 1:');
  });
});
