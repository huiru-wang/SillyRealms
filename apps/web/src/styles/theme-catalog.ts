import {type AppLocale} from '@sillyrealms/sdk/locale';
import {readLegacyOption} from '@sillyrealms/sdk/theme-file';
import {readThemeDirectory, type BasicColors} from '@sillyrealms/sdk/theme-directory';
import {applyTheme, resolveTheme, type ThemeDefinition, type ThemeMode} from './theme-colors.ts';

type ThemeOption = {definition: ThemeDefinition; names: Record<AppLocale, string>; sheet: string};
function readOption(value: unknown, defaults: BasicColors): ThemeOption {
  if (value && typeof value === 'object' && 'manifest' in value) {
    return readThemeDirectory(value, defaults);
  }
  return {...readLegacyOption(value), sheet: ''};
}

// Older installations stored either an ID or a complete, named built-in definition.
const legacyThemes = [
  ['graphite', '石墨', 'neutral-gray'],
  ['graphite', '石墨灰', 'neutral-gray'],
  ['deep-sea', '深海', 'neutral-gray'],
  ['slate', '夜岩蓝', 'neutral-gray'],
  ['pine', '松针', 'neutral-gray'],
  ['umber', '烟褐', 'neutral-gray'],
  ['linen', '亚麻', 'warm-white'],
  ['parchment', '砂纸', 'warm-white'],
  ['glacier', '冰川', 'warm-white'],
  ['mist', '雾银', 'warm-white'],
  ['mauve', '藕灰', 'warm-white'],
  ['porcelain', '瓷白', 'warm-white'],
  ['dark', '深色', 'neutral-gray'],
  ['light', '浅色', 'warm-white'],
] as const;

export function createThemeCatalog(files: Record<string, unknown>) {
  const basic = Object.entries(files)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, value]) => readOption(value, {}));
  let themeOptions = basic;
  let definitions = new Map(basic.map((option) => [option.definition.id, option.definition]));
  const defaults: Partial<Record<ThemeMode, ThemeDefinition>> = {};
  for (const {definition} of basic) {
    if (defaults[definition.baseMode] || definitions.size !== basic.length) throw Error('重复的基础主题');
    defaults[definition.baseMode] = definition;
  }

  const defaultColors: BasicColors = {light: defaults.light?.colors, dark: defaults.dark?.colors};
  function optionFor(definition: ThemeDefinition) {
    return themeOptions.find(option => option.definition === definition);
  }
  function apply(definition: ThemeDefinition) {
    return applyTheme(definition, document.documentElement, optionFor(definition)?.sheet);
  }
  function loadThemeFiles(items: {file: string; theme: unknown}[]) {
    const next = [...basic];
    const byId = new Map(basic.map((option) => [option.definition.id, option.definition]));
    for (const {file, theme} of items) {
      try {
        const option = readOption(theme, defaultColors);
        if (byId.has(option.definition.id)) throw Error('重复的主题 ID：' + option.definition.id);
        next.push(option);
        byId.set(option.definition.id, option.definition);
      } catch (error) {
        console.warn('Invalid theme:', file, error);
      }
    }
    themeOptions = next;
    definitions = byId;
  }
  if (!defaults.dark || !defaults.light) throw Error('缺少深色或浅色基础主题');
  function builtinTheme(mode: ThemeMode) {
    return defaults[mode]!;
  }

  function savedDefinition(saved: unknown): ThemeDefinition {
    if (typeof saved === 'string') {
      const replacement = legacyThemes.find(([id]) => id === saved);
      const definition = definitions.get(saved) ?? (replacement && definitions.get(replacement[2]));
      if (!definition && saved === 'cream-wild-pixel') {
        // Older copies of the example stored one ID and the selected appearance separately.
        const mode = localStorage.getItem('sr-studio-theme');
        const split = (mode === 'light' || mode === 'dark') && definitions.get(saved + '-' + mode);
        if (split && split.baseMode === mode) return split;
      }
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
    const resolved = apply(definition);
    try {
      const stored = optionFor(definition) ? definition.id : definition;
      localStorage.setItem('sr-studio-theme-definition', JSON.stringify(stored));
      localStorage.setItem('sr-studio-theme', resolved.mode);
    } catch {
      /* The current appearance still works when storage is unavailable. */
    }
    return resolved;
  }

  function forgetTheme(id: string) {
    if (basic.some(option => option.definition.id === id)) return;
    themeOptions = themeOptions.filter(option => option.definition.id !== id);
    definitions.delete(id);
    const root = document.documentElement;
    if (root.dataset.themeId === id) {
      setTheme(builtinTheme(root.dataset.theme === 'light' ? 'light' : 'dark'));
    } else {
      root.dispatchEvent(new CustomEvent('sr:appearance-changed', {bubbles: true}));
    }
  }

  function initializeTheme() {
    try {
      const saved = localStorage.getItem('sr-studio-theme-definition');
      if (saved) {
        apply(savedDefinition(JSON.parse(saved)));
        return;
      }
    } catch {
      /* Invalid or removed themes fall back to the saved mode. */
    }
    let mode: ThemeMode = 'dark';
    try {
      if (localStorage.getItem('sr-studio-theme') === 'light') mode = 'light';
    } catch {}
    apply(builtinTheme(mode));
  }
  return {getThemeOptions: () => themeOptions, loadThemeFiles, builtinTheme, setTheme, initializeTheme, forgetTheme};
}
