import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';

const dir=process.argv[2];
if(!dir)throw Error('Specify the comparison directory');
const profiles={'desktop-light':'桌面浅色','desktop-dark':'桌面深色','mobile-light':'手机浅色','mobile-dark':'手机深色'};
const common={
  library:'世界库',tags:'标签管理','world-menu':'世界卡操作','world-edit':'名称与标签',versions:'版本','world-delete':'删除世界卡确认',
  overview:'小饭馆介绍',characters:'角色',lore:'世界书','lore-item':'世界书条目',state:'世界状态',configuration:'世界配置',
  openings:'开局',create:'创建会话',driving:'教妹妹开车介绍',session:'会话主线','sidebar-characters':'舞台侧栏角色',
  'session-presets':'切换预设','session-settings':'会话设置',usage:'用量',collapsed:'收起输入框',commands:'命令菜单',
  models:'模型','add-model':'添加模型','provider-list':'模型服务商',presets:'预设','preset-menu':'预设操作',
  'instruction-menu':'节点操作',instruction:'指令编辑器',plugins:'插件','plugin-setting':'行动建议设置',settings:'设置',theme:'主题',drawer:'导航抽屉',
};
const extra={status:'会话状态','world-search':'搜索世界','rename-save':'重命名存档','delete-save':'删除存档确认','create-title':'创建时命名',
  capabilities:'添加能力和工具','capability-plugins':'选择插件','capability-selection':'勾选 Provider 和工具','capability-summary':'已添加的能力和工具'};
const results={};
const browser=await chromium.launch({channel:'chrome'});
try{
  const page=await browser.newPage();
  for(const id of Object.keys(profiles)){
    const folder=join(dir,id);
    const expected=Object.keys(common).filter(k=>k!=='drawer'||id.startsWith('mobile'));
    for(const side of ['old','new']){
      const {errors,pages}=JSON.parse(await readFile(join(folder,side,'report.json'),'utf8'));
      assert.deepEqual(errors,[]);
      assert.deepEqual(Object.keys(pages).sort(),[...expected,...(side==='new'?Object.keys(extra):[])].sort());
      for(const [name,entry] of Object.entries(pages))assert.equal(entry[1],id.split('-')[1],name);
    }
    const rows=results[id]={};
    for(const key of [...expected,...Object.keys(extra)]){
      const sources=await Promise.all((key in extra?['new']:['old','new']).map(async side=>
        'data:image/png;base64,'+(await readFile(join(folder,side,key+'.png'))).toString('base64')));
      const measure=await page.evaluate(async sources=>{
        const images=await Promise.all(sources.map(async src=>{
          const image=new Image();image.src=src;await image.decode();
          const {width,height}=image,canvas=document.createElement('canvas');
          canvas.width=width;canvas.height=height;
          const context=canvas.getContext('2d');context.drawImage(image,0,0);
          return {width,height,data:context.getImageData(0,0,width,height).data};
        }));
        const {width,height,data:a}=images[0],b=images[1];
        if(!b)return {width,height,changed:null};
        if(width!==b.width||height!==b.height)throw Error('Image dimensions differ');
        let changed=0;
        for(let i=0;i<a.length;i+=4){
          if(Math.max(Math.abs(a[i]-b.data[i]),Math.abs(a[i+1]-b.data[i+1]),Math.abs(a[i+2]-b.data[i+2]))>10)changed++;
        }
        return {width,height,changed};
      },sources);
      rows[key]=measure;
    }
  }
}finally{await browser.close();}
await writeFile(join(dir,'pixels.json'),JSON.stringify(results,null,2));
const labels={...common,...extra};
const cells=Object.keys(labels).map(key=>'<tr><th>'+labels[key]+'</th>'+Object.entries(results).map(([id,stats])=>{
  const row=stats[key];
  if(!row)return '<td>—</td>';
  const text=row.changed===null?'新增':(100*row.changed/row.width/row.height).toFixed(3)+'%';
  return '<td><a href="#'+id+'/'+key+'">'+text+'</a></td>';
}).join('')+'</tr>').join('');
const script=`
const profiles=${JSON.stringify(profiles)},labels=${JSON.stringify(labels)},results=${JSON.stringify(results)};
const panel=document.querySelector('section');
function display(){
  const [id,key]=location.hash.slice(1).split('/');
  if(!results[id]?.[key]){panel.hidden=true;return;}
  const row=results[id][key];
  panel.hidden=false;
  document.querySelector('h2').textContent=labels[key]+' · '+profiles[id]+' · '+row.width+' × '+row.height;
  const images=document.querySelector('div');images.replaceChildren();
  for(const side of row.changed===null?['new']:['old','new']){
    const link=document.createElement('a'),image=new Image();
    link.href=image.src=id+'/'+side+'/'+key+'.png';
    const name=side==='old'?'基准版本':'当前版本';
    image.alt=name+' · '+labels[key];link.append(name,image);images.append(link);
  }
  panel.scrollIntoView();
}
window.addEventListener('hashchange',display);display();`;
await writeFile(join(dir,'index.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>SR 前端页面对照</title>
<style>body{margin:24px auto;padding:0 16px;max-width:1600px;font:15px/1.6 system-ui;color:#25262c}table{border-collapse:collapse;width:100%;max-width:940px}th,td{text-align:left;padding:6px;border-bottom:1px solid #ddd}a{color:#454697}div{display:flex;gap:16px}div a{flex:1;min-width:0}img{display:block;max-width:100%;margin-top:6px}p{max-width:850px}section{min-height:90vh}@media(max-width:650px){div{display:block}table{font-size:12px}td,th{padding:3px}}</style>
<h1>SR 前端页面对照</h1>
<p>点击比例查看两张截图，点击截图查看原图。数字为任一 RGB 通道差值超过 10 的像素占比，保留三位小数。未裁剪页面，也未屏蔽动态数据。新增表示本版独有状态，横线表示该设备没有此状态。</p>
<section hidden><a href="#list">回到清单</a><h2></h2><div></div></section>
<table id="list"><thead><tr><th>页面和状态</th>${Object.values(profiles).map(name=>'<th>'+name+'</th>').join('')}</tr></thead><tbody>${cells}</tbody></table><script>${script}</script></html>`);
console.log('Compared',Object.values(results).flatMap(Object.values).filter(row=>row.changed!==null).length,'pairs');
