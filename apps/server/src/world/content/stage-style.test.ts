import {expect,it} from 'vitest';
import {stageStyle} from './stage-style.js';

const css=(value:string)=>stageStyle(value,'assets/ui/stage.css');
it('scopes lists and themes, normalizes local assets and namespaces fonts',()=>{
  const input=`@font-face{font-family:Paper;src:url(../paper.woff2) format("woff2")}
    [data-theme="dark"] [data-sr-stage], [data-sr-sidebar="left"]{background:url("./rice.png");--sr-world-font:Paper}`;
  const {style,files}=css(input);
  expect([...files]).toEqual(['assets/paper.woff2','assets/ui/rice.png']);
  expect(style).toContain(':root[data-theme="dark"] [data-sr-stage]');
  expect(style).toContain('[data-sr-stage] [data-sr-sidebar="left"]');
  expect(style).not.toContain('Paper');
  expect(css(input).style).not.toEqual(style);
});
it.each(['[data-sr-world]{}','[data-sr-stage="world"]{}','body{}','[data-sr-stage] + [data-sr-sidebar]{}','[data-sr-story],html{}','[data-sr-story]{&{color:red}}',
  '@import "style.css";','[data-sr-stage]{background:url(https://host/test.png)}','[data-sr-stage]{background:url(../../test.png)}',
  '[data-sr-story]{font:12px serif}','[data-sr-story]{color:red!important}','[data-sr-story]{position:fixed}',
  '[data-sr-stage]{background:image-set("https://host/foo.png" 1x)}','[data-sr-story]{background:var(--url)}',
  '@font-face{font-family:A;font-family:B;src:url(font.woff2)}',
  '[data-sr-stage]{background:url(font.woff)}','[data-sr-stage]{background:u\\72l(a.png)}','[data-sr-stage]{--sr-story-font-size:8px}'])
('rejects unsafe CSS %s',input=>expect(()=>css(input)).toThrow());
