// Parse source as data. Only a compiled regular expression is applied to sample tokens.
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const result = {items: [], matches: [], openings: [], diagnostics: []};
let ts;
try {
  ts = require(require.resolve('typescript', {paths: [__dirname, path.join(__dirname, '../../../apps/server')]}));
} catch {
  result.diagnostics.push({issue: 'typescript-unavailable', detail: 'Function and call spans unavailable'});
}
for (const unit of ts ? input.code : []) {
  const source = ts.createSourceFile('card.js', unit.text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  // TypeScript counts UTF-16 code units. Public ranges count Unicode code points.
  const offsets = new Uint32Array(unit.text.length + 1);
  let utf = 0, count = unit.offset;
  for (const char of unit.text) { offsets[utf] = count++; utf += char.length; }
  offsets[utf] = count;
  const label = node => (node?.text ?? node?.getText(source) ?? '').toString().slice(0,120);
  function emit(node, kind, name, extra={}) {
    result.items.push({path:unit.path, start:offsets[node.getStart(source)], end:offsets[node.end], kind, name, ...extra});
  }
  const bindings = new Map();
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isStringLiteral(node.initializer)) {
      const name=label(node.name), value=node.initializer.text;
      if (value.length<=160) bindings.set(name,bindings.has(name) && bindings.get(name)!==value ? null : value);
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const property=ts.isPropertyAccessExpression(node)?label(node.name):
        (ts.isStringLiteral(node.argumentExpression)?node.argumentExpression.text:bindings.get(label(node.argumentExpression)));
      if (property) {
        const assigned=ts.isBinaryExpression(node.parent) && node.parent.left===node && node.parent.operatorToken.kind===ts.SyntaxKind.EqualsToken;
        emit(node,assigned?'write-reference':'read-reference',property);
      }
    }
    if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) emit(node,'function',label(node.name));
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const init = node.initializer;
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) emit(node,'function',label(node.name));
      if (ts.isArrayLiteralExpression(init)) {
        for (const el of init.elements) {
          if (ts.isArrayLiteralExpression(el) && ts.isStringLiteral(el.elements[0] || el))
            emit(el,'table-row',label(el.elements[0]),{table:label(node.name), labels:el.elements.filter(ts.isStringLiteral).map(label)});
        }
      }
      if (ts.isCallExpression(init) && ts.isObjectLiteralExpression(init.arguments[0] || init) && label(init.expression).endsWith('.object')) {
        for (const prop of init.arguments[0].properties) emit(prop,'schema-property',label(prop.name),{schema:label(node.name)});
      }
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind===ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(node.left) && /^on\w+$/.test(label(node.left.name))) {
      const receiver=node.left.expression;
      const control=ts.isCallExpression(receiver) && receiver.arguments[0] && ts.isStringLiteral(receiver.arguments[0]) ? receiver.arguments[0].text : undefined;
      emit(node,'event-handler',label(node.left.name),{control, receiver:label(receiver)});
    }
    if (ts.isImportDeclaration(node)) emit(node,'external-import',label(node.moduleSpecifier));
    if (ts.isCallExpression(node)) {
      const name=label(node.expression), first=node.arguments[0];
      if (name.endsWith('.startsWith') && first && ts.isStringLiteral(first) && /[:：]\s*$/.test(first.text)) emit(node,'record-reader',first.text);
      if (/^(getVariables|updateVariablesWith|replaceVariables|createChatMessages|triggerSlash|fetch|eventOn)$|\.(?:getItem|setItem|addEventListener)$/.test(name))
        {
          const target = node.arguments.find(ts.isObjectLiteralExpression);
          const type = target?.properties.find(p=>label(p.name)==='type');
          emit(node,'call',name,{scope:type?.initializer && ts.isStringLiteral(type.initializer)?type.initializer.text:undefined});
        }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  for(const error of source.parseDiagnostics.slice(0,8))
    result.diagnostics.push({path:unit.path,offset:offsets[error.start],issue:'partial-syntax',code:error.code});
}
for (const [index, spec] of input.rules.entries()) {
  if (typeof spec !== 'string' || !spec) continue;
  try {
    const last=spec.lastIndexOf('/');
    const literal=spec.startsWith('/') && last>0;
    const rx=new RegExp(literal?spec.slice(1,last):spec,literal?spec.slice(last+1):'');
    const context=vm.createContext({rx, tokens:input.markers, matches:[]});
    vm.runInContext('for (const token of tokens) {rx.lastIndex=0;const m=rx.exec(token);if(m)matches.push([token,m.slice(1)])}',context,{timeout:300});
    result.matches.push(...context.matches.map(([token,groups])=>[index,token,groups]));
    const actual=vm.createContext({rx, samples:input.openings, hits:[]});
    vm.runInContext(`
      for (const sample of samples) {
        rx.lastIndex=0;
        const matches=rx.global ? sample.text.matchAll(rx) : [rx.exec(sample.text)];
        let previous=0, offset=0;
        for (const match of matches) {
          if (!match) continue;
          offset+=Array.from(sample.text.slice(previous,match.index)).length;
          const length=Array.from(match[0]).length;
          hits.push([sample.path,offset,length]);
          previous=match.index+match[0].length;
          offset+=length;
        }
      }`,actual,{timeout:500});
    result.openings.push(...actual.hits.map(hit=>[index,...hit]));
  } catch (error) { result.diagnostics.push({rule:index,issue:'regex-unverified',detail:error.message}); }
}
process.stdout.write(JSON.stringify(result));
