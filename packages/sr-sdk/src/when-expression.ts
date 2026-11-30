import { parseExpressionAt, type AnyNode } from 'acorn';
import { parseStateReference } from '@sillyrealms/sdk/state-reference';
import type { StateScope } from '@sillyrealms/sdk/state-validation';

export type WhenStateReference = { path: (string | number)[]; scope: StateScope };

const operators = new Set(['===', '!==', '<', '<=', '>', '>=', '+', '-', '*', '/', '%']);
const logical = new Set(['&&', '||', '??']);
function unsupported(): never { throw new Error('Unsupported when expression'); }

export function whenStateReference(source: string): WhenStateReference {
  const ref = parseStateReference(source);
  if (ref.ids === '*' || ref.multiple || ref.parts[0] !== 'value') unsupported();
  return { scope: ref.scope, path: [ref.ids[0]!, ...ref.parts.slice(1)] };
}

/** Validate the bounded author expression grammar; this module never evaluates expressions. */
export function parseWhen(input: string, onReference?: (reference: WhenStateReference) => void): AnyNode {
  if (new TextEncoder().encode(input).length > 4096) unsupported();
  const root = parseExpressionAt(input, 0, { ecmaVersion: 'latest' });
  if (input.slice(root.end).trim()) unsupported();
  let count = 0;
  const validate = (node: AnyNode): void => {
    if (++count > 256) unsupported();
    switch (node.type) {
      case 'Literal':
        if (!(node.value === null || ['string', 'number', 'boolean'].includes(typeof node.value))) unsupported();
        break;
      case 'UnaryExpression':
        if (!['!', '+', '-'].includes(node.operator)) unsupported();
        validate(node.argument); break;
      case 'BinaryExpression':
        if (!operators.has(node.operator)) unsupported();
        validate(node.left); validate(node.right); break;
      case 'LogicalExpression':
        if (!logical.has(node.operator)) unsupported();
        validate(node.left); validate(node.right); break;
      case 'ConditionalExpression':
        validate(node.test); validate(node.consequent); validate(node.alternate); break;
      case 'MemberExpression': {
        const reference = whenStateReference(input.slice(node.start, node.end));
        onReference?.(reference);
        break;
      }
      default: unsupported();
    }
  };
  validate(root);
  return root;
}
