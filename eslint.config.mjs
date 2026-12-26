import ts from 'typescript-eslint';
import {ignored,sqliteRoot} from './tools/architecture/modules.mjs';

export default [
  {ignores: [...ignored.map(name => '**/'+name+'/**'),'apps/android/{build,.gradle,.kotlin}/**','apps/android/app/{build,.cxx}/**']},
  {
    files:['**/*.{mjs,js,ts,mts,tsx}'],
    languageOptions:{parser:ts.parser},
    plugins:{'@typescript-eslint':ts.plugin},
    rules:{
      'no-debugger':'error', 'no-eval':'error','no-new-func':'error',
      'no-restricted-syntax':['error','ExportAllDeclaration'],
      '@typescript-eslint/no-explicit-any':'error',
      '@typescript-eslint/no-unused-vars':['error',{argsIgnorePattern:'^_'}],
      'no-restricted-imports':['error','sqlite','node:sqlite'],
    },
  },
  {files:[sqliteRoot+'/**'],rules:{'no-restricted-imports':'off'}},
];
