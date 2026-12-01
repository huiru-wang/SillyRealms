import type { StageResource, WorldView } from '../stage-contract.js';
import './protocol.js';
import './player.js';

type Actor = {
  id: string; name: string; spriteId: string; url: string;
  position: 'left' | 'center' | 'right'; idle: 'sway' | 'breathe';
};
type Change =
  | { type: 'background'; url: string; transition: string }
  | { type: 'enter'; actor: Actor; direction: string | null }
  | { type: 'update'; actor: Actor }
  | { type: 'exit'; id: string; direction: string | null };
type Cue = { type: 'sound'; url: string; at: number }
  | { type: 'fx'; target: string; motion: 'hop' | 'nod' | 'tilt'; at: number };
export type VNScene = {
  title: string;
  pages: readonly {
    text: string; speaker: string | null; speakerName: string; background: string | null;
    music: string | null; actors: readonly Actor[]; changes: readonly Change[]; cues: readonly Cue[];
  }[];
};
type VNInput = { xml: string; characters?: WorldView['characters']; resources?: readonly StageResource[] };
type VNOptions = { resolveAsset?: (asset: string, resource: StageResource) => string | null };
export type VNPlayerOptions = { xml?: string; suggestions?: readonly string[]; allowInput?: boolean };
export interface VNPlayerElement extends HTMLElement {
  setActions(suggestions: readonly string[], allowInput: boolean): void;
  loadCompiled(scene: VNScene, options?: VNPlayerOptions): void;
}

declare global {
  interface Window {
    SRVN: { compile(input: VNInput, options?: VNOptions): VNScene };
  }
}

/** The same classic-script implementation is also loadable directly from file:// in an author's demo. */
export function compileVN(input: VNInput, options?: VNOptions): VNScene {
  return window.SRVN.compile(input, options);
}
