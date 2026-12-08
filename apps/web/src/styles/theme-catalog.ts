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
      const definition=definitions.get(saved);
      if (!definition) throw Error('未知主题');
      return definition;
    }
    resolveTheme(saved);
    return saved as ThemeDefinition;
  }

  function setTheme(definition: ThemeDefinition) {
    const resolved = apply(definition);
    try {
      const stored = optionFor(definition) ? definition.id : definition;
      localStorage.setItem('sr.v34.theme', JSON.stringify(stored));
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
      const saved = localStorage.getItem('sr.v34.theme');
      if (saved) {
        apply(savedDefinition(JSON.parse(saved)));
        return;
      }
    } catch { /* Ignore an unavailable setting. */ }
    apply(builtinTheme('dark'));
  }
  return {getThemeOptions: () => themeOptions, loadThemeFiles, builtinTheme, setTheme, initializeTheme, forgetTheme};
}
