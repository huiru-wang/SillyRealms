import {DEFAULT_LOCALE, type AppLocale} from '@sillyrealms/sdk/locale';
import {parseThemeFile} from '@sillyrealms/sdk/theme-file';
import {applyTheme, resolveTheme, type ThemeDefinition, type ThemeMode} from './theme-colors.ts';

type ThemeOption = {definition: ThemeDefinition; names: Record<AppLocale, string>};

function readOption(value: unknown): ThemeOption {
  const {id, baseMode, names: labels, colors: s} = parseThemeFile(value);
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
  const basic = Object.entries(files).sort(([a],[b])=>a.localeCompare(b)).map(([,value])=>readOption(value));
  let themeOptions = basic;
  let definitions = new Map(basic.map(option=>[option.definition.id, option.definition]));
  const defaults: Partial<Record<ThemeMode, ThemeDefinition>> = {};
  for (const {definition} of basic) {
    if (defaults[definition.baseMode] || definitions.size !== basic.length) throw Error('重复的基础主题');
    defaults[definition.baseMode] = definition;
  }

  function loadThemeFiles(items: {file:string; theme:unknown}[]) {
    const next = [...basic];
    const byId = new Map(basic.map(option=>[option.definition.id, option.definition]));
    for (const {file,theme} of items) {
      try {
        const option = readOption(theme);
        if (byId.has(option.definition.id)) throw Error('重复的主题 ID：' + option.definition.id);
        next.push(option);
        byId.set(option.definition.id,option.definition);
      } catch (error) {
        console.warn('Invalid theme:',file,error);
      }
    }
    themeOptions = next;
    definitions = byId;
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
  return {getThemeOptions:()=>themeOptions, loadThemeFiles, builtinTheme, setTheme, initializeTheme};
}
