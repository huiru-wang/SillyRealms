import {parse, type ChildNode} from 'postcss';
import {COLOR_TOKENS, color, type ColorToken, type ThemeMode} from '@sillyrealms/sdk/theme-palette';

export const MAX_THEME_CSS = 128 * 1024;
export const MAX_THEME_MANIFEST = 8192;
export const MAX_THEME_ZIP = 400 * 1024;
const components = new Set(
  'button icon-button row-button workspace-item input textarea field field-caption field-description select-trigger select-panel select-option switch switch-track switch-thumb range panel badge flyout menu menu-item dialog dialog-header dialog-footer dialog-backdrop toast spinner page-header page-title page-description composer composer-editor composer-placeholder world-card session-row'
    .split(' ')
    .map((name) => '.sr-' + name)
);
const contexts = new Set([
  '[data-model-list]',
  '[data-preset-list]',
  '[data-plugin-list]',
  '[data-world-content]',
  '[data-session-detail]',
  '.settings-page',
  '.sr-preset-actions',
  '.sr-world-actions',
  '.sr-node-actions',
  '.sr-session-actions',
]);
const radii = new Set([
  '--radius-control',
  '--radius-item',
  '--radius-panel',
  '--radius-overlay',
  '--radius-md',
  '--radius-sm',
  '--radius-xs',
  '--radius-card',
]);
const length = /^(?:0|(?:\d|[12]\d|3[0-2])px)$/;
const visualProps =
  /^(?:color|background-color|accent-color|border(?:-(?:top|bottom|left|right|inline-start|inline-end|color|width|style|radius))?|box-shadow|font-family|font-weight|letter-spacing|transform)$/;
const tokenValue = /^(?:[\w#. ,%()-]+)$/;
const state =
  /^(?::(?:hover|active|enabled|disabled|focus-visible|read-only|checked)|\[(?:data-variant|data-intent|data-size|data-action|data-status|data-active|data-error|aria-expanded|aria-pressed|aria-checked|aria-current|aria-invalid|aria-selected|aria-disabled|aria-busy)="[a-z-]+"\])/;
function validSelector(input: string) {
  const parts = input.split(/\s+/);
  if (parts.length > 1 && contexts.has(parts[0]!)) parts.shift();
  if (parts.length !== 1) return false;
  let rest = parts[0]!;
  const head = /^\.[a-z-]+/.exec(rest)?.[0];
  if (!head || !components.has(head)) return false;
  rest = rest.slice(head.length);
  const context = /^\.[a-z-]+/.exec(rest)?.[0];
  if (context && contexts.has(context)) rest = rest.slice(context.length);
  while (rest) {
    const part = state.exec(rest);
    if (!part) return false;
    rest = rest.slice(part[0].length);
  }
  return true;
}

function visualValue(prop: string, value: string) {
  if (!visualProps.test(prop) || value.length > 180 || !tokenValue.test(value)) return false;
  // Values may read only known local color variables. No URL, escape, at-rule or arbitrary function.
  let text = value.replace(/var\((--[a-z-]+)\)/g, (original, key: string) =>
    COLOR_TOKENS.includes(key.slice(2) as ColorToken) ? '#000000' : original
  );
  if (prop === 'transform') return /^(?:none|translate\(\s*-?[0-4]px\s*,\s*-?[0-4]px\s*\))$/.test(text);
  text = text.replace(/rgba?\([^()]+\)/g, (part) => (color(part) ? '#000000' : part));
  return !/[()]/.test(text);
}
function invalid(node: ChildNode, detail: string): never {
  throw Error('theme.css ' + (node.source?.start?.line ?? 1) + ' — ' + detail);
}
export function parseThemeStyle(source: unknown, isolated = false, expectedMode?: ThemeMode) {
  if (
    typeof source !== 'string' ||
    source.length > MAX_THEME_CSS ||
    new TextEncoder().encode(source).length > MAX_THEME_CSS
  )
    throw Error('theme.css 超出大小限制');
  const colors: Partial<Record<ColorToken, string>> = {};
  const rules: string[] = [];
  let mode = expectedMode;
  let ruleBytes = 0;
  let declarationVisits = 0;
  const root = parse(source, {from: undefined});
  for (const node of root.nodes) {
    if (node.type === 'comment') continue;
    if (node.type !== 'rule') invalid(node, '仅支持主题样式规则');
    const selectors = node.selectors;
    declarationVisits += selectors.length * (node.nodes.length + 1);
    if (declarationVisits > MAX_THEME_CSS) invalid(node, '展开后的主题规则过多');
    for (const raw of selectors) {
      const selector = raw.trim();
      const prefix = /^\.theme-(light|dark)(?:\s+|$)/.exec(selector);
      if (prefix) {
        const declared = prefix[1] as ThemeMode;
        if (mode && mode !== declared) invalid(node, '每个主题只允许一种外观，请将亮色与暗色分别打包');
        mode = declared;
      }
      const target = prefix ? selector.slice(prefix[0].length).trim() : selector;
      const global = target === 'body' || target === ':root' || target === '';
      if (!global && !validSelector(target)) invalid(node, '未知组件选择器 ' + target);
      const declarations: string[] = [];
      for (const decl of node.nodes) {
        if (decl.type === 'comment') continue;
        if (decl.type !== 'decl' || decl.important) invalid(decl, '无效的样式声明');
        const prop = decl.prop, value = decl.value.trim();
        if (global && prop.startsWith('--') && COLOR_TOKENS.includes(prop.slice(2) as ColorToken)) {
          if (!color(value)) invalid(decl, '无效的颜色 ' + prop);
          colors[prop.slice(2) as ColorToken] = value;
        } else {
          if (global ? !(radii.has(prop) && length.test(value)) : !visualValue(prop, value))
            invalid(decl, '不支持的属性或值 ' + prop);
          declarations.push(prop + ':' + value);
        }
      }
      if (declarations.length) {
        const scope =
          ':where(.frame-composer, .frame-composer *, [data-sr-theme-surface], [data-sr-theme-surface] *)';
        const subject = global ? 'body' : target + (isolated ? scope : '');
        const block = '{' + declarations.join(';') + '}';
        ruleBytes += (global ? 4 : target.length) + block.length + 1;
        if (ruleBytes > MAX_THEME_CSS) invalid(node, '展开后的主题规则过大');
        rules.push(subject + block);
      }
    }
  }
  return {mode: mode ?? 'light', colors, sheet: rules.join('\n')};
}
