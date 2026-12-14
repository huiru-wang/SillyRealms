// Existing targets keep their original frame scope. New scene rules use their owning surface.
export const themeTargets = {
  button: 'shared', 'icon-button': 'shared', 'row-button': 'shared', 'workspace-item': 'shared',
  input: 'shared', textarea: 'shared', field: 'shared', 'field-caption': 'shared', 'field-description': 'shared',
  'select-trigger': 'shared', 'select-panel': 'shared', 'select-option': 'shared',
  switch: 'shared', 'switch-track': 'shared', 'switch-thumb': 'shared', range: 'shared',
  panel: 'shared', badge: 'shared', flyout: 'shared', menu: 'shared', 'menu-item': 'shared',
  dialog: 'shared', 'dialog-header': 'shared', 'dialog-footer': 'shared', 'dialog-backdrop': 'shared',
  toast: 'shared', spinner: 'shared', 'page-header': 'shared', 'page-title': 'shared', 'page-description': 'shared',
  composer: 'shared', 'composer-editor': 'shared', 'composer-placeholder': 'shared',
  'world-card': 'shared', 'session-row': 'shared',
  'composer-button': 'composer', 'command-menu': 'composer', 'command-option': 'composer',
  'session-toolbar': 'host', 'preset-section': 'host', 'world-content': 'host',
} as const;

export type ThemeTarget = keyof typeof themeTargets;
export function themeClass(target: ThemeTarget) {
  return 'sr-' + target;
}

export const themeContexts = new Map<string,'shared' | 'host'>([
  ['[data-model-list]', 'shared'], ['[data-preset-list]', 'shared'], ['[data-plugin-list]', 'shared'],
  ['[data-world-content]', 'shared'], ['[data-session-detail]', 'shared'], ['.settings-page', 'shared'],
  ['.sr-preset-actions', 'shared'], ['.sr-world-actions', 'shared'],
  ['.sr-node-actions', 'shared'], ['.sr-session-actions', 'shared'],
  ['[data-world-viewport]', 'host'],
]);
export const themeRadii = new Set([
  '--radius-control', '--radius-item', '--radius-panel', '--radius-overlay', '--radius-md',
  '--radius-sm', '--radius-xs', '--radius-card', '--radius-composer',
]);
export const radiusValue = /^(?:0|(?:\d|[12]\d|3[0-2])px)$/;
export const materialProperty = '--composer-material';
export type ComposerMaterial = 'solid' | 'glass';
export function isComposerMaterial(value: string): value is ComposerMaterial {
  return value === 'solid' || value === 'glass';
}
export const visualProps =
  /^(?:color|background-color|accent-color|border(?:-(?:top|bottom|left|right|inline-start|inline-end|color|width|style|radius))?|box-shadow|font-family|font-weight|letter-spacing|transform)$/;
export const themeState =
  /^(?::(?:hover|active|enabled|disabled|focus-visible|read-only|checked)|\[(?:data-variant|data-intent|data-size|data-action|data-status|data-active|data-error|aria-expanded|aria-pressed|aria-checked|aria-current|aria-invalid|aria-selected|aria-disabled|aria-busy)="[a-z-]+"\])/;
