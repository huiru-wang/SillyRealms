import {ZipFile} from '@sillyrealms/server/testing';
import {buffer} from 'node:stream/consumers';
import {vi,onTestFinished} from 'vitest';

export async function archive(entries:Record<string,string>){
  const zip=new ZipFile(),body=buffer(zip.outputStream);
  for(const [path,content] of Object.entries(entries))zip.addBuffer(Buffer.from(content),path);
  zip.end();
  return body;
}

// Only loopback requests go to the real network. GitHub fixtures exercise the production client.
export function releases(repo='alice/demo'){
  const state={
    version:'1.0.0',sha:'1'.repeat(40),id:repo.toLowerCase(),repo,fullName:'',repositoryId:1234,
    tag:'',draft:false,prerelease:false,annotated:true,code:200,notes:'Initial release',
    specVersion:'0.1',minHostVersion:'0.1.0',location:'',delay:undefined as ((signal:AbortSignal)=>Promise<void>)|undefined,
    archiveName:'Memory',beforeDownload:undefined as ((signal:AbortSignal)=>Promise<void>)|undefined,
    manifest(){
      return {specVersion:this.specVersion,id:this.id,name:'Memory',version:this.version,minHostVersion:this.minHostVersion,
        settings:'components/Settings.tsx'};
    },
  };
  const requests:string[]=[],downloads:number[]=[];
  const original=globalThis.fetch;
  const spy=vi.spyOn(globalThis,'fetch').mockImplementation(async(input,options)=>{
    const url=new URL(input instanceof Request?input.url:String(input));
    if(url.hostname==='127.0.0.1'||url.hostname==='localhost')return original(input,options);
    requests.push(url.href);
    const base='/repos/'+state.repo;
    if(url.hostname==='codeload.github.com'&&url.pathname.toLowerCase()==='/'+state.repo.toLowerCase()+'/legacy.zip/'+state.sha){
      if(state.beforeDownload)await state.beforeDownload(options!.signal!);
      if(state.location)return Response.redirect(state.location,302);
      const zip=await archive({'snapshot/manifest.json':JSON.stringify({...state.manifest(),name:state.archiveName}),
        'snapshot/components/Settings.tsx':'export default ()=>null;'});
      downloads.push(zip.length);
      return new Response(new Uint8Array(zip));
    }
    if(url.hostname!=='api.github.com'||!url.pathname.toLowerCase().startsWith(base.toLowerCase()))throw Error('UNEXPECTED_DESTINATION');
    const tag=state.tag||'v'+state.version;
    const object={type:'commit',sha:state.sha};
    switch(url.pathname.slice(base.length)){
      case '':return Response.json({id:state.repositoryId,full_name:state.fullName||state.repo,private:false});
      case '/releases/latest':
        if(state.delay)await state.delay(options!.signal!);
        if(state.code!==200)return new Response(null,{status:state.code});
        return Response.json({tag_name:tag,draft:state.draft,prerelease:state.prerelease,body:state.notes,target_commitish:'devel'});
      case '/git/ref/tags/'+encodeURIComponent(tag):
        return Response.json({object:state.annotated?{type:'tag',sha:'e'.repeat(40)}:object});
      case '/git/tags/'+'e'.repeat(40):return Response.json({object});
      case '/contents/manifest.json':
        if(url.searchParams.get('ref')===state.sha)return Response.json(state.manifest());
        break;
    }
    throw Error('UNEXPECTED_REQUEST');
  });
  onTestFinished(()=>{spy.mockRestore();});
  return {state,requests,downloads,url:'https://github.com/'+state.repo};
}
