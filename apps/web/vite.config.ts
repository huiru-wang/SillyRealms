import {defineConfig} from 'vite';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
export default defineConfig(({mode})=>{
  const frame=mode==='frame';
  return {
    plugins:frame?[{name:'compiler-wasm',buildStart(){
      this.emitFile({type:'asset',fileName:'esbuild.wasm',source:readFileSync(resolve(import.meta.dirname,
        '../../packages/sr-ui-compiler/node_modules/esbuild-wasm/esbuild.wasm'))});
    }}]:[],
    build:{target:'es2022',outDir:frame?'dist/frame':'dist/host',rollupOptions:{input:frame?'frame.html':'index.html'}},
  };
});
