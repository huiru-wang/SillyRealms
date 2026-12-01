import {DEFAULT_LOCALE, SUPPORTED_LOCALES, type AppLocale} from '@sillyrealms/sdk/locale';
import {applyTheme, resolveTheme, type ThemeDefinition, type ThemeMode} from './theme-colors.ts';

const colorFields = ['canvas', 'rail', 'surface', 'ink', 'muted', 'line', 'edge', 'selected', 'popup', 'hover', 'accent'] as const;
type ThemeOption = {definition: ThemeDefinition; names: Record<AppLocale, string>};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readOption(value: unknown): ThemeOption {
  if (!record(value) || Object.keys(value).some(key => !['id', 'baseMode', 'names', 'colors'].includes(key))) throw Error('无效的主题文件字段');
  const {id, baseMode, names, colors} = value;
  if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(id)) throw Error('主题 ID 无效');
  if (baseMode !== 'light' && baseMode !== 'dark') throw Error('baseMode 必须为 light 或 dark');
  if (!record(names)) throw Error('缺少多语言名称');
  const labels = {} as Record<AppLocale, string>;
  for (const locale of SUPPORTED_LOCALES) {
    const label = names[locale];
    if (typeof label !== 'string' || !label.trim() || label.length > 80) throw Error('无效的主题名称：' + locale);
    labels[locale] = label.trim();
  }
  if (!record(colors) || Object.keys(colors).length !== colorFields.length) throw Error('主题需要 11 个配色字段');
  const s = {} as Record<typeof colorFields[number], string>;
  for (const field of colorFields) {
    const hex = colors[field];
    if (typeof hex !== 'string' || !/^#[a-f\d]{6}$/i.test(hex)) throw Error('无效的六位色值：' + field);
    s[field] = hex;
  }
  const definition: ThemeDefinition = {version: 1, id, name: labels[DEFAULT_LOCALE], baseMode, colors: {
    canvas: s.canvas, 'canvas-glow': 'rgba(0,0,0,0)', 'sidebar-bg': s.rail, 'sidebar-edge': s.line,
    surface: s.surface, 'surface-raised': s.popup, 'surface-hover': s.hover, 'surface-active': s.selected,
    stroke: s.line, 'stroke-strong': s.edge, text: s.ink, 'text-secondary': s.muted, 'text-muted': s.muted,
    accent: s.accent, focus: s.accent, 'accent-soft': s.surface, 'accent-selected': s.selected,
    'selection-bg': s.selected, 'selection-border': s.edge, 'glass-bg': s.rail,
    shade: baseMode === 'dark' ? 'rgba(10,11,12,.64)' : 'rgba(24,25,26,.32)',
  }};
  resolveTheme(definition);
  return {definition, names: labels};
}

// Older installations stored either an ID or a complete, named built-in definition.
const legacyThemes = [
  ['graphite', '石墨', 'neutral-gray'], ['graphite', '石墨灰', 'neutral-gray'],
  ['deep-sea', '深海', 'rock-gray'], ['slate', '夜岩蓝', 'rock-gray'],
  ['pine', '松针', 'neutral-gray'], ['umber', '烟褐', 'neutral-gray'],
  ['linen', '亚麻', 'paper-walnut'], ['parchment', '砂纸', 'paper-walnut'],
  ['glacier', '冰川', 'warm-white'], ['mist', '雾银', 'warm-white'],
  ['mauve', '藕灰', 'shell-rose'], ['porcelain', '瓷白', 'warm-white'],
  ['dark', '深色', 'neutral-gray'], ['light', '浅色', 'warm-white'],
] as const;

export function createThemeCatalog(files: Record<string, unknown>) {
  const themeOptions: ThemeOption[] = [];
  const definitions = new Map<string, ThemeDefinition>();
  const defaults: Partial<Record<ThemeMode, ThemeDefinition>> = {};
  for (const path of Object.keys(files).sort()) {
    try {
      const option = readOption(files[path]);
      const {id, baseMode} = option.definition;
      if (definitions.has(id)) throw Error('重复的主题 ID：' + id);
      if (path.includes('/basic/')) {
        if (defaults[baseMode]) throw Error('重复的基础主题模式：' + baseMode);
        defaults[baseMode] = option.definition;
      }
      definitions.set(id, option.definition);
      themeOptions.push(option);
    } catch (error) {
      throw Error(path + '：' + (error instanceof Error ? error.message : String(error)));
    }
  }
  if (!defaults.dark || !defaults.light) throw Error('缺少深色或浅色基础主题');
  function builtinTheme(mode: ThemeMode) { return defaults[mode]!; }

  function savedDefinition(saved: unknown): ThemeDefinition {
    if (typeof saved === 'string') {
      const replacement = legacyThemes.find(([id]) => id === saved);
      const definition = definitions.get(saved) ?? (replacement && definitions.get(replacement[2]));
      if (!definition) throw Error('未知主题');
      return definition;
    }
    const {id, name, mode} = resolveTheme(saved);
    const previous = legacyThemes.find(([oldId, oldName]) => id === oldId && name === oldName);
    const replacement = previous && definitions.get(previous[2]);
    const definition = saved as ThemeDefinition;
    if (previous && !(id === mode && definition.colors !== undefined)) {
      return replacement?.baseMode === mode ? replacement : builtinTheme(mode);
    }
    return definition;
  }

  function setTheme(definition: ThemeDefinition) {
    const resolved = applyTheme(definition);
    try {
      const stored = definitions.get(definition.id) === definition ? definition.id : definition;
      localStorage.setItem('sr-studio-theme-definition', JSON.stringify(stored));
      localStorage.setItem('sr-studio-theme', resolved.mode);
    } catch { /* The current appearance still works when storage is unavailable. */ }
    return resolved;
  }

  function initializeTheme() {
    try {
      const saved = localStorage.getItem('sr-studio-theme-definition');
      if (saved) {
        applyTheme(savedDefinition(JSON.parse(saved)));
        return;
      }
    } catch { /* Invalid or removed themes fall back to the saved mode. */ }
    let mode: ThemeMode = 'dark';
    try { if (localStorage.getItem('sr-studio-theme') === 'light') mode = 'light'; } catch {}
    applyTheme(builtinTheme(mode));
  }
  return {themeOptions, builtinTheme, setTheme, initializeTheme};
}
