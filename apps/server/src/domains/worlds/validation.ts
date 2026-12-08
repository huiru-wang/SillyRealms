import {componentEntries,extensionList} from '../../shared/stage-ui.js';
import { builtinResourceMedia } from '@sillyrealms/sdk/world-resources';
import { mediaType } from '../../platform/media-type.js';
import { z } from 'zod';
import { isReleaseVersion } from '@sillyrealms/sdk/release-version';
import type { WorldPublication } from './types.js';
import { parseWhen } from '@sillyrealms/sdk/when-expression';
import { parseSRAssetUri, resolveSRAssetUrl } from '@sillyrealms/sdk/assets';
import {
  openingStateOverrides, validateStateItems, validateStateSchema,
  type StateSchema, type StateItem,
} from '@sillyrealms/sdk/state-validation';
import { AppError } from '../../platform/errors.js';
import { invalidUserNameReference, userNameReferenceHint } from '../../shared/prompt-template.js';
import { compileTemplate } from '../../infrastructure/template-runtime/compiler.mjs';
import type { JsonObject, JsonValue } from '../../infrastructure/database/connection.js';


const atomicStateSchema = z.custom<StateSchema>((value) => value !== null && typeof value === 'object');
const nonblank=z.string().refine(v=>v.trim().length>0,'Expected nonempty text');

function authorTemplate(source: string, ctx: z.RefinementCtx): void {
  try { compileTemplate(source); }
  catch (error) {
    ctx.addIssue({ code: 'custom', message: 'Invalid EJS template: ' + (error instanceof Error ? error.message : 'syntax error') });
  }
}

const authorContent = z.string().superRefine(authorTemplate);
const authorLoreContent = nonblank.superRefine(authorTemplate);
const id=z.string().trim().min(1);

const condition=z.string().superRefine((value,ctx)=>{
  try {parseWhen(value);} catch {ctx.addIssue({code:'custom',message:'Unsupported when expression'});}
});
const rules={
  mode:z.enum(['always','on_mention','never']).optional(), keywords:z.array(nonblank).optional(),
  keyword_logic:z.enum(['any','all']).optional(), exclude_keywords:z.array(nonblank).optional(), when:condition.optional(),
};
function keywords(rule:{mode?:string;keywords?:string[]},ctx:z.RefinementCtx) {
  if(rule.mode==='on_mention' && !rule.keywords?.length) ctx.addIssue({code:'custom',path:['keywords'],message:'Expected at least one keyword'});
}
const load=z.object(rules).strict().superRefine(keywords);
const loreLoad=z.object({...rules,order:z.number().int().optional()}).strict().superRefine(keywords);
const assetReference = nonblank.superRefine((value, ctx) => {
  try {
    if (/^sr-asset:/i.test(value)) parseSRAssetUri(value, 'assets');
    else {
      if (!/^https?:\/\//i.test(value)) throw new Error('Expected an absolute HTTP(S) URL');
      resolveSRAssetUrl(value, null);
    }
  } catch {
    ctx.addIssue({ code: 'custom', message: 'Expected an HTTP(S) URL or sr-asset://assets/ package path' });
  }
});
const resourceGroup = z.object({
  type: id, prompt: nonblank.optional(),
  items: z.array(z.object({ id, asset: assetReference, prompt: nonblank }).strict()),
}).strict().superRefine((group, ctx) => {
  const builtin = builtinResourceMedia(group.type);
  if (!builtin && group.prompt === undefined) {
    ctx.addIssue({ code: 'custom', path: ['prompt'], message: 'Custom resource groups require a prompt' });
  }
  group.items.forEach((item, i) => {
    if (!item.asset.startsWith('sr-asset://')) return;
    const category = mediaType(item.asset).split('/')[0];
    if (builtin ? category !== builtin : category !== 'image' && category !== 'audio') {
      ctx.addIssue({ code: 'custom', path: ['items', i, 'asset'], message: 'Expected ' + (builtin ?? 'image or audio') + ' asset' });
    }
  });
});
const resourceGroups = z.array(resourceGroup).superRefine((groups, ctx) => {
  const types = new Set<string>();
  const ids = new Set<string>();
  groups.forEach((group, g) => {
    if (types.has(group.type)) ctx.addIssue({ code: 'custom', path: [g, 'type'], message: 'Duplicate resource type' });
    types.add(group.type);
    group.items.forEach((item, i) => {
      if (ids.has(item.id)) ctx.addIssue({ code: 'custom', path: [g, 'items', i, 'id'], message: 'Duplicate resource ID' });
      ids.add(item.id);
    });
  });
});

const componentId=z.string().regex(/^[A-Za-z_$][A-Za-z0-9_$-]*$/);
const componentView=z.object({type:z.literal('component'),component:componentId}).strict();
const presentationSchema=z.discriminatedUnion('type', [
  z.object({type:z.literal('markdown'),text:nonblank.refine(value=>Buffer.byteLength(value,'utf8')<=100000,'Exceeds 100000 bytes')}).strict(),
  componentView,
]);
const character=z.object({id,name:nonblank,presentation:presentationSchema.optional(),prompt:authorContent.optional(),avatar:z.string().optional(),order:z.number().int().optional(),user_selectable:z.boolean().optional(),load:load.optional()}).strict();
const openingItems = z.unknown().transform((value, ctx): StateItem[] => {
  try { validateStateItems(value); return value; }
  catch (error) {
    ctx.addIssue({ code: 'custom', message: error instanceof Error ? error.message : 'Invalid opening state' });
    return z.NEVER;
  }
});
export const openingSchema=z.object({id,name:nonblank,user_character_ids:z.array(id).min(1).optional(),content:nonblank.refine(value => !invalidUserNameReference.test(value), userNameReferenceHint),state:openingItems.optional(),presentation:presentationSchema.optional()}).strict();
const lore=z.object({id,title:z.string().optional(),prompt:authorLoreContent,enabled:z.boolean().optional(),load:loreLoad.optional()}).strict();
function unique(items:{id:string}[],ctx:z.RefinementCtx) {
  const seen=new Set<string>();
  items.forEach((item,i)=>{if(seen.has(item.id)) ctx.addIssue({code:'custom',path:[i,'id'],message:'Duplicate ID'}); seen.add(item.id);});
}
const characters = z.array(character).superRefine(unique)
  .refine(items => items.some(item => item.user_selectable === true), 'Expected a selectable user character');
const boundedBytes=(limit:number)=>z.string().refine(value=>Buffer.byteLength(value,'utf8')<=limit,`Exceeds ${limit} bytes`);
const renderRule=z.object({
  id,
  name:z.string().optional(),
  roles:z.array(z.enum(['user','assistant'])).min(1),
  pattern:z.string().min(1).max(2000),
  flags:z.string().optional(),
  replacement:z.discriminatedUnion('type',[
    z.object({type:z.literal('markdown'),text:boundedBytes(100000)}).strict(),
    z.object({type:z.literal('html'),text:boundedBytes(100000)}).strict(),
    z.object({type:z.literal('component'),component:componentId}).strict(),
  ]),
}).strict().superRefine((rule,ctx)=>{
  const flags=rule.flags??'g';
  if(!/^[gimsu]*$/.test(flags) || new Set(flags).size!==flags.length) {
    ctx.addIssue({code:'custom',path:['flags'],message:'Invalid regular expression flags'});return;
  }
  try {new RegExp(rule.pattern,flags);} catch {ctx.addIssue({code:'custom',path:['pattern'],message:'Invalid regular expression'});}
});
const messageRender=z.object({
  rules:z.array(renderRule).max(100).superRefine(unique).optional(),
}).strict();
const componentPath=z.string().superRefine((value,ctx)=>{
  try {parseSRAssetUri(value,'components');} catch {ctx.addIssue({code:'custom',message:'Expected an sr-asset://components/ package path'});}
});
const componentSource=z.object({
  id:componentId,
  path:componentPath.optional(),
  component:boundedBytes(1024*1024).optional(),
}).strict().superRefine((value,ctx)=>{
  if(value.path===undefined && !value.component?.trim())ctx.addIssue({code:'custom',message:'Expected path or nonempty component'});
});
const components=z.array(componentSource).max(100).superRefine(unique).superRefine((value,ctx)=>{
  if(value.reduce((total,item)=>total+Buffer.byteLength(item.component??'','utf8'),0)>2*1024*1024)ctx.addIssue({code:'custom',message:'Components exceed 2 MiB'});
});
const extensions = z.custom<Record<string, unknown>>(
  value => value !== null && typeof value === 'object' && !Array.isArray(value), 'Expected extension object',
).superRefine((value, ctx) => {
  if (value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.hasOwn(value, 'cover_mosaic_enabled') && typeof value.cover_mosaic_enabled !== 'boolean') {
    ctx.addIssue({ code: 'custom', path: ['cover_mosaic_enabled'], message: 'Expected boolean' });
  }
});
function publicationUrl(protocols: readonly string[], update = false) {
  return z.string().refine(value => {
    try {
      const url = new URL(value);
      return value === value.trim() && /^https?:\/\//i.test(value) && protocols.includes(url.protocol)
        && !url.username && !url.password && (!update || !url.hash);
    } catch { return false; }
  }, update ? 'Expected an absolute HTTPS update URL without credentials or fragment' : 'Expected an absolute HTTP(S) URL');
}
const publicationSchema = z.object({
  authors: z.array(z.object({ name: nonblank, url: publicationUrl(['http:', 'https:']).optional() }).strict()).min(1),
  creator_notes: z.string().optional(),
  release: z.object({
    version: z.string().refine(isReleaseVersion, 'Expected a stable MAJOR.MINOR.PATCH version'),
    published_at: z.iso.datetime({ offset: true }),
    notes: z.string(),
  }).strict(),
  homepage: publicationUrl(['http:', 'https:']).optional(),
  update_url: publicationUrl(['https:'], true).optional(),
}).strict();
const worldData=z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,127}$/),
  publication: publicationSchema,
  name:id,presentation:presentationSchema.optional(),tags:z.array(id).optional(),cover:z.string().optional(),
  characters,
  openings:z.array(openingSchema).min(1).superRefine(unique),state:atomicStateSchema.optional(),
  resources:resourceGroups.optional(),
  lorebook:z.object({entries:z.array(lore).superRefine(unique)}).strict().optional(),message_render:messageRender.optional(),components:components.optional(),stage_component:componentId.optional(),extensions:extensions.optional()
}).strict();
const schema = z.object({ spec_version: z.literal('0.5'), data: worldData }).strict();
const current = z.object({ spec_version: z.literal('0.6'), data: worldData.omit({stage_component:true}).extend({
  components: componentEntries.optional(),
  ui: z.object({stage_component:componentId.optional(),stage_extensions:extensionList.optional()}).strict().optional()
}) }).strict();

export type WorldCard = { spec_version: '0.5' | '0.6'; data: z.infer<typeof worldData> & {ui?: z.infer<typeof current>['data']['ui']} };

export class CardError extends AppError {
  constructor(readonly path: string, readonly reason: string) {
    super('INVALID_WORLD_CARD', path + ': ' + reason);
  }
}

function location(parts: PropertyKey[]): string {
  return parts.reduce<string>((path, part) => path + (typeof part === 'number' ? '[' + part + ']' : '.' + String(part)), '$');
}

export function validateWorldStateDefinition(value: unknown): asserts value is StateSchema {
  try {
    validateStateSchema(value);
    for (const scope of ['global', 'session', 'run'] as const) {
      for (const [index, definition] of (value[scope] ?? []).entries()) {
        const path = '$.data.state.' + scope + '[' + index + ']';
        if (invalidUserNameReference.test(definition.description)) throw new CardError(path + '.description', userNameReferenceHint);
        for (const [key, rule] of Object.entries(definition.rules ?? {})) {
          if (invalidUserNameReference.test(rule)) throw new CardError(path + '.rules[' + JSON.stringify(key) + ']', userNameReferenceHint);
        }
      }
    }
  } catch (error) {
    if (error instanceof CardError) throw error;
    throw new CardError('$.data.state', error instanceof Error ? error.message : 'Invalid state definition');
  }
}

/** Validate the author protocol and references without executing narrative rules. */
export function validateCard(raw: unknown): WorldCard {
  function depth(value: unknown, level: number): void {
    if (level > 64) throw new CardError('$', 'World exceeds maximum depth');
    if (value && typeof value === 'object') for (const child of Object.values(value)) depth(child, level + 1);
  }
  depth(raw, 0);
  const rawState = (raw as { data?: { state?: unknown } } | null)?.data?.state;
  if (rawState !== undefined) validateWorldStateDefinition(rawState);
  const parsed = (raw as {spec_version?:unknown} | null)?.spec_version === '0.6' ? current.safeParse(raw) : schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new CardError(location(issue.path), issue.message);
  }
  const card: WorldCard = parsed.data;
  const components = new Set(card.data.components?.map(component => component.id));
  const reference = (id: string | undefined, path: string) => {
    if (id !== undefined && !components.has(id)) throw new CardError(path, 'Component not found');
  };
  const presentationReference = (value: z.infer<typeof presentationSchema> | undefined, path: string) => {
    if (value?.type === 'component') reference(value.component, path + '.component');
  };
  presentationReference(card.data.presentation, '$.data.presentation');
  card.data.characters.forEach((character, index) => {
    presentationReference(character.presentation, '$.data.characters[' + index + '].presentation');
  });
  reference(card.data.ui?.stage_component, '$.data.ui.stage_component');
  card.data.ui?.stage_extensions?.forEach((item,i) => reference(item.component, '$.data.ui.stage_extensions['+i+'].component'));
  reference(card.data.stage_component, '$.data.stage_component');
  const selectableIds = new Set(card.data.characters.filter(character => character.user_selectable).map(character => character.id));
  card.data.openings.forEach((opening, index) => {
    const path = '$.data.openings[' + index + ']';
    const seen = new Set<string>();
    opening.user_character_ids?.forEach((id, position) => {
      const field = path + '.user_character_ids[' + position + ']';
      if (!selectableIds.has(id)) throw new CardError(field, 'Expected a selectable character from this world');
      if (seen.has(id)) throw new CardError(field, 'Duplicate character ID');
      seen.add(id);
    });
    presentationReference(opening.presentation, path + '.presentation');
    if (!opening.state?.length) return;
    try { openingStateOverrides(card.data.state?.run ?? [], opening.state); }
    catch (error) { throw new CardError(path + '.state', error instanceof Error ? error.message : 'Invalid opening state'); }
  });
  card.data.message_render?.rules?.forEach((rule, index) => {
    if (rule.replacement.type === 'component') reference(rule.replacement.component, '$.data.message_render.rules[' + index + '].replacement.component');
  });
  return card;
}

export function validateWorldExtensions(value: JsonValue): asserts value is JsonObject {
  const result = extensions.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0]!;
    throw new CardError(location(['data', 'extensions', ...issue.path]), issue.message);
  }
}

export function validateCharacters(value: unknown): WorldCard['data']['characters'] {
  const result = characters.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0]!;
    throw new CardError(location(['data', 'characters', ...issue.path]), issue.message);
  }
  return result.data;
}

// Older installations and released files may include the former group field.
export function withoutLegacyResourceMedia(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value.map(group => {
    if (!group || typeof group.type !== 'string' || !Array.isArray(group.items) ||
        (group.media !== 'image' && group.media !== 'audio')) return group;
    const builtin = builtinResourceMedia(group.type);
    if (builtin && builtin !== group.media) return group;
    const current = { ...group };
    delete current.media;
    return current;
  });
}

export function parseStoredResources(value: unknown) {
  if (value === null) return null;
  const result = resourceGroups.safeParse(withoutLegacyResourceMedia(value));
  if (result.success) return result.data;
  const issue = result.error.issues[0]!;
  throw new CardError(location(['data', 'resources', ...issue.path]), issue.message);
}

export function validateComponents(value: unknown) { return components.parse(value); }

export function validateWorldPublication(value: unknown): WorldPublication {
  const result = publicationSchema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0]!;
    throw new CardError(location(['data', 'publication', ...issue.path]), issue.message);
  }
  return result.data;
}
