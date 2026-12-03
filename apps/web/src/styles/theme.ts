import {createThemeCatalog} from './theme-catalog.ts';

export * from './theme-colors.ts';

const basic = import.meta.glob('./themes/basic/*.json', {eager:true, import:'default'});
export const {getThemeOptions, loadThemeFiles, builtinTheme, setTheme, initializeTheme} = createThemeCatalog(basic);
