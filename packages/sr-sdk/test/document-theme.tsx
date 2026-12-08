import {createRoot} from 'react-dom/client';
import {setReadingStyle} from '../src/markdown/reading-style-dom';
import {WorldDocumentRenderer} from '../src/world-document/WorldDocumentRenderer';
import {WorldDocumentRenderer as StageDocument} from '../src/stage/document';
import {SRAssetProvider} from '../src/asset-context';
import '../src/markdown/default.css';

const root = createRoot(document.querySelector('#root')!);
const wait = () => new Promise(resolve => setTimeout(resolve,100));
const checks: {name:string;pass:boolean}[] = [];
function check(name:string, value:unknown) { checks.push({name,pass:!!value}); }
const source = '<!doctype html><style>.note{color:red;position:fixed}</style><p class="note" style="color:green">正文</p><script>bad()</script>';
const base = 'http://127.0.0.1:9/api/v1/worlds/test/resources/';

async function run() {
  document.documentElement.dataset.theme = 'light';
  root.render(<>
    <div id="notice"><WorldDocumentRenderer content={source}/></div>
    <section id="document" style={{color:'var(--text)'}}><WorldDocumentRenderer content={source} showStyleWarning={false}/></section>
    <aside><WorldDocumentRenderer content={'<q>你好</q>'}/></aside>
    <SRAssetProvider baseUrl={base}>
      <WorldDocumentRenderer content={'![图](sr-asset://assets/harbor.png)'}/>
      <StageDocument content={'![图](sr-asset://assets/harbor.png)'}/>
    </SRAssetProvider>
  </>);
  await wait();
  const article = document.querySelector('#document')!;
  const note = article.querySelector<HTMLElement>('.note')!;
  const quote = document.querySelector('aside q')!;
  check('document roots render in place with no nested frame',!document.querySelector('iframe') && note);
  check('filters scripts and unsafe style while preserving author text',!article.querySelector('script') && getComputedStyle(note).position !== 'fixed' && note.textContent === '正文');
  check('the owner controls filtered-style notices',document.querySelector('#notice [role=alert]') && !article.querySelector('[role=alert]'));
  const images = [...document.querySelectorAll('img')];
  check('document and stage share resource resolution',images.length === 2 && images.every(image => image.src === base+'assets/harbor.png'));
  check('light dialogue uses the light reading color',getComputedStyle(quote).color === 'rgb(128, 96, 0)');
  document.documentElement.dataset.theme = 'dark';
  document.documentElement.style.setProperty('--text','#f3eef7');
  check('dark theme updates mounted text',getComputedStyle(quote).color === 'rgb(244, 213, 99)' && getComputedStyle(article).color === 'rgb(243, 238, 247)');
  const range = document.createRange();
  range.selectNodeContents(note);
  const selection = document.getSelection()!;
  selection.removeAllRanges(); selection.addRange(range);
  setReadingStyle('p {color:rgb(54,65,76)}');
  check('reading style overrides author styling without remount',getComputedStyle(note).color === 'rgb(54, 65, 76)' && article.querySelector('.note') === note);
  check('reading style preserves selection',selection.toString() === '正文' && selection.getRangeAt(0) === range);
  setReadingStyle('');
  check('removing reader style restores author inline color',getComputedStyle(note).color === 'rgb(0, 128, 0)');
  root.render(<div id="measure" style={{width:600,display:'flow-root'}}><WorldDocumentRenderer content={Array(60).fill('长文会随可用宽度换行。'.repeat(6)).join('\n\n')}/></div>);
  await wait();
  const reader = document.querySelector<HTMLElement>('#measure')!;
  const wide = reader.getBoundingClientRect().height;
  reader.style.width = '300px';
  const narrow = reader.getBoundingClientRect().height;
  check('long content grows with narrower width',narrow > wide && wide > 0);
  setReadingStyle('.sr-markdown {margin-block:11.5px;line-height:3}');
  check('reader margins and line height contribute to natural height',reader.getBoundingClientRect().height > narrow);
  setReadingStyle('');
  reader.style.width = '600px';
  check('text shrinks without replacing the root',reader.getBoundingClientRect().height === wide);
  root.unmount();
  const standalone = document.getElementById('results');
  (standalone ?? document.getElementById('result'))!.textContent = JSON.stringify(checks);
  document.title = checks.every(c=>c.pass) ? (standalone ? 'PASS' : 'passed') : 'FAIL';
}
void run().catch(error => {
  (document.getElementById('results') ?? document.getElementById('result'))!.textContent = String(error);
  document.title = 'FAIL';
});
