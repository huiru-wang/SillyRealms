import {createThemeFiles} from './themes.js';
import {createImportTheme} from './import.js';
import {MarkdownStyles} from './markdown.js';
import {readThemeDirectory,type ThemeDirectory} from './theme-directory.js';
import {parseThemeStyle} from './theme-style.js';
import {resolveTheme} from './theme-palette.js';
import {readLegacyOption} from './theme-file.js';
import {compileReadingStyle} from './reading-style.js';
export function appearance(root:string,defaults:ThemeDirectory[]){
  const themes=createThemeFiles(root);
  const markdownStyles=new MarkdownStyles(root);
  const importTheme=createImportTheme({themes,markdownStyles});
  const builtin=defaults.map(t=>readThemeDirectory(t).id);
  function list(){
    const user=themes.list().items.map(t=>t.theme);
    const items=[...defaults,...user].map(theme=>{
      const {definition,names}='manifest' in theme?readThemeDirectory(theme):readLegacyOption(theme);
      const css='manifest' in theme?theme.css:null;
      return {...resolveTheme(definition),names,builtin:builtin.includes(definition.id),
        host:css?parseThemeStyle(css).sheet:'',frame:css?parseThemeStyle(css,true).sheet:''};
    });
    return {items};
  }
  return {list,importTheme,remove:themes.remove,initialize:themes.initializePackage,markdown:{
    list:()=>markdownStyles.list(),remove:(id:string)=>markdownStyles.remove(id),
    import:(file:string,bytes:Uint8Array)=>markdownStyles.import(file,bytes),
    read(id:string){const result=markdownStyles.read(id);return {...result,css:compileReadingStyle(result.source)};},
  }};
}
export {languageNames} from './locale.js';
export type {ThemeDirectory} from './theme-directory.js';
