import {SUPPORTED_LOCALES, type AppLocale} from '@sillyrealms/sdk/locale';

const colorFields = ['canvas', 'rail', 'surface', 'ink', 'muted', 'line', 'edge', 'selected', 'popup', 'hover', 'accent'] as const;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parseThemeFile(value: unknown) {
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
  return {id, baseMode: baseMode as 'light' | 'dark', names: labels, colors: s};
}
