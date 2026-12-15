import type {MessageRule} from './story-types.js';

export const stageSlots = ['header', 'story.before', 'story.after', 'sidebar', 'floating', 'composer.button'] as const;
export type StageSlot = (typeof stageSlots)[number];
export type StageExtension = { id: string; slot: StageSlot; component: string };
export type MountedExtension = StageExtension & { owner: string; module: string };
export type ComponentEntry = { id: string; path: string };

/** Package-local UI declarations shared by world cards and plugins. */
export type PackageUI = {
  components?: ComponentEntry[];
  stage_slots?: StageExtension[];
  message_rules?: MessageRule[];
};

export type WorldUI = PackageUI & { stage_main?: string };
