import {api} from '../api';
import {initializeTheme,loadThemeFiles} from './theme';

// Only the management host reads the catalog. Frames receive the resolved appearance.
let pending: Promise<void> | undefined;
export function refreshThemes() {
  pending ??= api<{items:{file:string;theme:unknown}[]}>('v1/themes')
    .then(({items}) => {
      loadThemeFiles(items);
      initializeTheme();
    })
    .catch(error => console.warn('Unable to load interface themes',error))
    .finally(() => { pending = undefined; });
  return pending;
}
