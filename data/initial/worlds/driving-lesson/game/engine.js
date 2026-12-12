// The installed 2.2.4 distribution is the source of the bundled physics and renderer.
import release from './release-engine.cjs';
const engine = release.default.get('@sr-world/driving-lesson');
export const {beginTurn, clockText, ingest, initial, maps, mountView, nextSilence, observation, parseLine, personalities, restore, step} = engine;
