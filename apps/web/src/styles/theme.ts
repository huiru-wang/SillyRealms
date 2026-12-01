import {createThemeCatalog} from './theme-catalog.ts';

export * from './theme-colors.ts';

const files = import.meta.glob('./themes/{basic,personal}/*.json', {eager: true, import: 'default'});
export const {themeOptions, builtinTheme, setTheme, initializeTheme} = createThemeCatalog(files);
