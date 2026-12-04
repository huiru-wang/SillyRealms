import {api, ApiError} from '../api';
import {forgetTheme, getThemeOptions, initializeTheme, loadThemeFiles, setTheme} from './theme';
import {applyImportedReadingStyle, reserveReadingSelection, type ReadingStyleFile} from './reading-style';

type ThemeCatalog = {items: {file: string; theme: unknown}[]};

// Only the management host reads the catalog. Frames receive the resolved appearance.
let pending: Promise<void> | undefined;
export function refreshThemes() {
  pending ??= api<ThemeCatalog>('v1/themes')
    .then(({items}) => {
      loadThemeFiles(items);
      initializeTheme();
    })
    .catch((error) => console.warn('Unable to load interface themes', error))
    .finally(() => {
      pending = undefined;
    });
  return pending;
}

export async function importInterfaceTheme(file: File) {
  const readingRevision = reserveReadingSelection();
  const form = new FormData();
  form.append('file', file);
  const {id, items, readingStyle} = await api<ThemeCatalog & {id: string; readingStyle?: ReadingStyleFile}>(
    'v1/themes/import', {method: 'POST', body: form}
  );
  await pending;
  loadThemeFiles(items);
  const option = getThemeOptions().find((item) => item.definition.id === id);
  if (!option) throw Error('无法加载已导入的主题');
  setTheme(option.definition);
  if (readingStyle) applyImportedReadingStyle(readingStyle, readingRevision);
  return Boolean(readingStyle);
}

export async function deleteInterfaceTheme(id: string) {
  try {
    await api('v1/themes/' + encodeURIComponent(id), {method: 'DELETE'});
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error;
  }
  await pending;
  forgetTheme(id);
}
