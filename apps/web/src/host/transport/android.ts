import {webOrigin,type AndroidRequest} from '@sillyrealms/contracts/native';
type Bridge={postMessage(data:string):void;onmessage:(e:MessageEvent<string>)=>void};
const port=typeof window!=='undefined'&&location.origin===webOrigin&&window===window.top
  ?(window as Window & {SRAndroid?:Bridge}).SRAndroid:undefined;
let next=0;
const calls=new Map<number,{resolve(value:string):void;reject(error:Error):void}>();
if(port){
  port.onmessage=({data})=>{
    const {id,value,error}=JSON.parse(data);
    const call=calls.get(id);
    calls.delete(id);
    if(error)call?.reject(Error(error));else call?.resolve(value);
  };
  document.addEventListener('click',event=>{
    if(event.target instanceof HTMLInputElement&&event.target.type==='file')document.documentElement.dataset.srFilePicker=String(performance.now());
  },true);
}
function invoke(request:AndroidRequest){
  return new Promise<string>((resolve,reject)=>{
    const id=++next;
    calls.set(id,{resolve,reject});
    port!.postMessage(JSON.stringify({id,...request}));
  });
}
export const session=port?invoke({action:'session'}):undefined;
export function save(path:string){
  const match=/^\/worlds\/([^/]+)\/(original|export)$/.exec(path);
  if(port&&match)return invoke({action:'saveWorld',world:decodeURIComponent(match[1]!),kind:match[2] as 'original'|'export'});
}
