// The installed 2.2.4 distribution is the source of the bundled physics and renderer.
import release from './release-engine.cjs';
const engine = release.default.get('@sr-world/driving-lesson');
export const {beginTurn, clockText, ingest, initial, maps, nextSilence, observation, parseLine, personalities, restore, step} = engine;

export function mountView(node, read, tick, mouthOpen) {
  // The packaged renderer reads these two ticks for its binary mouth pose.
  // Give the renderer its own view so subtitles, simulation and saves keep their original clock.
  return engine.mountView(node, () => {
    const state = read();
    return {...state, speechStart: state.gameTick, speechEnd: state.gameTick + Number(mouthOpen())};
  }, tick);
}
