import {
  COLOR_TOKENS,
  color,
  resolveTheme,
  type ColorToken,
  type ThemeMode,
  type ResolvedTheme,
  type ThemeDefinition,
} from '@sillyrealms/sdk/theme-palette';
export * from '@sillyrealms/sdk/theme-palette';
import type {ComposerMaterial} from '@sillyrealms/sdk/theme-contract';
import {parseThemeStyle} from '@sillyrealms/sdk/theme-style';
const sheets = new WeakMap<HTMLElement, {source: string; node: HTMLStyleElement}>();
function installSheet(root: HTMLElement, source: string, css: string, material?: ComposerMaterial) {
  const old = sheets.get(root);
  if (material) root.dataset.composerMaterial = material;
  else delete root.dataset.composerMaterial;
  if (!source) {
    old?.node.remove();
    sheets.delete(root);
    return;
  }
  if (old?.source === source) return;
  const node = old?.node ?? root.ownerDocument.createElement('style');
  node.textContent = css;
  if (!node.isConnected) root.ownerDocument.head.append(node);
  sheets.set(root, {source, node});
}
export function applyTheme(
  definition: ThemeDefinition,
  root: HTMLElement = document.documentElement,
  sheet = ''
): ResolvedTheme {
  const resolved = resolveTheme(definition); // Validate the whole theme before touching the DOM.
  const parsed = sheet ? parseThemeStyle(sheet, false, resolved.mode) : undefined;
  installSheet(root, sheet, parsed?.sheet ?? '', parsed?.material);
  for (const key of COLOR_TOKENS) root.style.setProperty('--' + key, resolved.colors[key]);
  root.classList?.toggle('theme-light', resolved.mode === 'light');
  root.classList?.toggle('theme-dark', resolved.mode === 'dark');
  root.dataset.theme = resolved.mode;
  root.dataset.themeId = resolved.id;
  root.dispatchEvent(new CustomEvent('sr:appearance-changed', {bubbles: true}));
  return resolved;
}
export type Appearance = {version: 1; mode: ThemeMode; colors: Record<string, string>; sheet?: string};
export function readAppearance(): Appearance {
  const css = getComputedStyle(document.documentElement);
  return {
    version: 1,
    sheet: sheets.get(document.documentElement)?.source ?? '',
    mode: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
    colors: Object.fromEntries(COLOR_TOKENS.map((k) => ['--' + k, css.getPropertyValue('--' + k).trim()])),
  };
}
/** Revalidate and scope every new component sheet inside the isolated document. */
export function applyAppearance(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const data = value as Appearance;
  if (
    data.version !== 1 ||
    !['light', 'dark'].includes(data.mode) ||
    !data.colors ||
    typeof data.colors !== 'object' ||
    Array.isArray(data.colors)
  )
    return false;
  const entries = Object.entries(data.colors);
  if (
    entries.length !== COLOR_TOKENS.length ||
    entries.some(
      ([key, v]) =>
        !COLOR_TOKENS.includes(key.slice(2) as ColorToken) ||
        !key.startsWith('--') ||
        typeof v !== 'string' ||
        !color(v)
    )
  )
    return false;
  const root = document.documentElement;
  if (data.sheet !== undefined && typeof data.sheet !== 'string') return false;
  const source = data.sheet ?? '';
  if (source !== (sheets.get(root)?.source ?? '') || (source && data.mode !== root.dataset.theme)) {
    try {
      const parsed = parseThemeStyle(source, true, data.mode);
      installSheet(root, source, parsed.sheet, parsed.material);
    } catch {
      return false;
    }
  }
  root.classList?.toggle('theme-light', data.mode === 'light');
  root.classList?.toggle('theme-dark', data.mode === 'dark');
  for (const [key, v] of entries) document.documentElement.style.setProperty(key, v);
  document.documentElement.dataset.theme = data.mode;
  return true;
}
export const STORY_COLOR_MAP = {
  bg: 'reading-bg',
  surface: 'reading-surface',
  text: 'reading-text',
  muted: 'reading-muted',
  line: 'reading-border',
  accent: 'accent',
  focus: 'focus',
  danger: 'danger',
  speech: 'reading-speech',
} as const;
