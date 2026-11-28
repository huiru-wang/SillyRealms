import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

// Render the same source that ships inside the official card.
const sourceRoots = [new URL('../../../examples/worlds/', import.meta.url).href, new URL('../src/', import.meta.url).href];
const isSource = url => sourceRoots.some(root => url.startsWith(root));
const loader = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (isSource(context.parentURL??'') && (specifier==='react'||specifier==='react/jsx-runtime')) {
      return nextResolve(specifier,{...context,parentURL:import.meta.url});
    }
    if (context.parentURL && isSource(context.parentURL) && specifier.startsWith('.') && specifier.endsWith('.js')) {
      const original = new URL(specifier, context.parentURL);
      if (!existsSync(original)) {
        for (const extension of ['.ts', '.tsx']) {
          const candidate = new URL(specifier.slice(0, -3) + extension, context.parentURL);
          if (existsSync(candidate)) return nextResolve(candidate.href, context);
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (isSource(url) && url.endsWith('.tsx')) {
      const {outputText} = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
        fileName: fileURLToPath(url),
        compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
      });
      return {format: 'module', source: outputText, shortCircuit: true};
    }
    return nextLoad(url, context);
  },
});
after(() => loader.deregister());

const {default:LoadingText}=await import('../../../examples/worlds/official-stage/components/LoadingText.tsx');
function waitingLabels(html) {
  return [...html.matchAll(/<span class="sr-loading-accessible">([^<]*)<\/span>/g)].map(match => match[1]);
}

test('LoadingText is reusable outside the stage and preserves complete accessible text and Unicode graphemes', () => {
  assert.equal(renderToStaticMarkup(React.createElement(LoadingText, {text: ''})), '');
  const text = 'A 👩🏽‍🚀 e\u0301 中';
  const html = renderToStaticMarkup(React.createElement(LoadingText, {text}));
  assert.deepEqual(waitingLabels(html), [text]);
  assert.match(html, /class="sr-loading-visual" aria-hidden="true"/);
  const glyphs = [...html.matchAll(/class="sr-loading-glyph sr-loading-char"[^>]*>([^<]*)<\/span>/g)].map(match => match[1]);
  assert.deepEqual(glyphs, ['A', ' ', '👩🏽‍🚀', ' ', 'e\u0301', ' ', '中']);
});
