// Keep the driving simulation while exercising stage UI without a WebGL renderer.
const modules = require('driving-bundle').default;
export const {nextSilence,beginTurn,personalities,clockText,initial,ingest,maps,observation,parseLine,restore,step}
  = modules.get('@sr-world/driving-lesson');
export function mountView(){return ()=>{};}
