import {providers} from './pi/index.js';
import {listTtsModels} from './tts/index.js';
export const speech=listTtsModels();
export const images=providers.flatMap(p=>p.entries.map(entry=>({providerId:p.id,provider:p.name,...entry})));
