export type ResourceMedia = 'image' | 'audio';
export type ResourceItem = { id: string; asset: string; prompt: string };
export type ResourceGroup = { type: string; media?: ResourceMedia; prompt?: string; items: ResourceItem[] };

export function builtinResourceMedia(type: string): ResourceMedia | undefined {
  switch (type) {
    case 'sprite':
    case 'background': return 'image';
    case 'music':
    case 'sound': return 'audio';
    default: return undefined;
  }
}
