import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {Readable} from 'node:stream';
import {mediaType} from './media-type.js';

export async function fileResponse(request:Request,path:string,dispose?:()=>Promise<void>) {
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW).catch(async()=>{await dispose?.();throw Error('FILE_NOT_FOUND');});
  let streaming=false;
  const close=async()=>{try{await file.close();}finally{await dispose?.();}};
  try {
    const stat=await file.stat();
    if(!stat.isFile())throw Error('FILE_NOT_FOUND');
    const size=stat.size;
    const etag='"'+[stat.ino,size,stat.mtimeMs].join('-')+'"';
    const headers=new Headers({'Content-Type':mediaType(path),'Accept-Ranges':'bytes',ETag:etag,
      'Content-Security-Policy':"default-src 'none'; sandbox",'Cache-Control':'no-cache'});
    if(mediaType(path)==='image/svg+xml'){
      headers.set('X-Content-Type-Options','nosniff');
      headers.set('Content-Disposition','attachment; filename="image.svg"');
    }
    if(request.headers.get('If-None-Match')===etag)return new Response(null,{status:304,headers});
    const range=request.headers.get('Range');
    const partial=!!range&&(!request.headers.has('If-Range')||request.headers.get('If-Range')===etag);
    let start=0,end=size-1;
    if(partial){
      const m=/^bytes=(\d*)-(\d*)$/.exec(range);
      start=m?.[1]?Number(m[1]):Math.max(0,size-Number(m?.[2]));
      end=m?.[1]&&m[2]?Math.min(end,Number(m[2])):end;
      if(!m||!m[1]&&!m[2]||start>end||!Number.isSafeInteger(start)){
        headers.set('Content-Range','bytes */'+size);
        return new Response(null,{status:416,headers});
      }
      headers.set('Content-Range','bytes '+start+'-'+end+'/'+size);
    }
    headers.set('Content-Length',String(end-start+1));
    const init={headers,status:partial?206:200};
    if(request.method==='HEAD'||!size)return new Response(null,init);
    const input=file.createReadStream({start,end,autoClose:true,signal:request.signal});
    input.once('close',()=>void dispose?.().catch(()=>console.error({code:'FILE_RELEASE_FAILED'})));
    const response=new Response(Readable.toWeb(input) as ReadableStream<Uint8Array>,init);
    streaming=true;
    return response;
  }finally{if(!streaming)await close();}
}
