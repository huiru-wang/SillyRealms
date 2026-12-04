import grayManifest from '../../../../data/initial/interface-themes/neutral-gray/manifest.json';
import grayStyle from '../../../../data/initial/interface-themes/neutral-gray/theme.css?raw';
import whiteManifest from '../../../../data/initial/interface-themes/warm-white/manifest.json';
import whiteStyle from '../../../../data/initial/interface-themes/warm-white/theme.css?raw';
import {createThemeCatalog} from './theme-catalog.ts';

export * from './theme-colors.ts';

const basic = {
  'neutral-gray': {manifest: grayManifest, css: grayStyle},
  'warm-white': {manifest: whiteManifest, css: whiteStyle},
};

export const {getThemeOptions, loadThemeFiles, builtinTheme, setTheme, initializeTheme, forgetTheme} = createThemeCatalog(basic);
