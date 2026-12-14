import type {MarkdownStyles} from '../../markdown-styles/index.js';
import type {createThemeFiles} from '../service.js';

type Dependencies = {
  themes: Pick<ReturnType<typeof createThemeFiles>, 'prepareImport' | 'install'>;
  markdownStyles: Pick<MarkdownStyles, 'importWithReceipt' | 'remove'>;
};

export function createImportTheme({themes, markdownStyles}: Dependencies) {
  return async (filename: string, bytes: Uint8Array, expectedId?: string) => {
    const theme = await themes.prepareImport(filename, bytes);
    if (expectedId !== undefined && theme.id !== expectedId) throw Error('Unexpected initial theme ID: ' + theme.id);
    // A retry can reuse the identical reading file. Only roll back a file this import created.
    const reading = theme.reading === undefined ? undefined
      : markdownStyles.importWithReceipt('theme-' + theme.id + '.css', theme.reading);
    try {
      const result = themes.install(theme);
      return {...result, ...(reading && {readingStyle: reading.style})};
    } catch (error) {
      if (reading?.created) markdownStyles.remove(reading.style.id);
      throw error;
    }
  };
}
