import {SUPPORTED_LOCALES, DEFAULT_LOCALE, type AppLocale} from '@sillyrealms/sdk/locale';
import {resolveTheme, type ThemeDefinition, type ThemeMode} from '@sillyrealms/sdk/theme-palette';
import {isReleaseVersion} from '@sillyrealms/sdk/release-version';
import {parseThemeStyle} from '@sillyrealms/sdk/theme-style';

export type ThemeDirectory = {
  manifest: {id: string; name: Record<AppLocale, string>; version: string; author: string};
  css: string;
};
export type BasicColors = Partial<Record<ThemeMode, ThemeDefinition['colors']>>;
export function readThemeDirectory(value: unknown, defaults: BasicColors = {}) {
  const input = value as Partial<ThemeDirectory> | null;
  const m = input?.manifest;
  if (
    !m ||
    Object.keys(m).some((k) => !['id', 'name', 'version', 'author'].includes(k)) ||
    typeof m.id !== 'string' ||
    !/^[a-z][a-z0-9-]{0,63}$/.test(m.id) ||
    !isReleaseVersion(m.version) ||
    typeof m.author !== 'string' ||
    !m.author.trim() ||
    m.author.length > 120 ||
    !m.name ||
    typeof m.name !== 'object' ||
    Object.keys(m.name).length !== SUPPORTED_LOCALES.length ||
    SUPPORTED_LOCALES.some(
      (lang) => typeof m.name[lang] !== 'string' || !m.name[lang].trim() || m.name[lang].length > 80
    )
  ) {
    throw Error('无效的主题 manifest.json，请检查 id、三种语言的 name、version 和 author');
  }
  const {mode, colors, sheet} = parseThemeStyle(input.css);
  const definition: ThemeDefinition = {
    version: 1,
    id: m.id,
    name: m.name[DEFAULT_LOCALE],
    baseMode: mode,
    colors: {...defaults[mode], ...colors},
  };
  resolveTheme(definition);
  return {id: m.id, names: m.name, definition, sheet};
}
