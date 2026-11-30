import { describe, expect, it } from 'vitest';
import { evaluateWhen, type StateViews } from './when.js';

const views: StateViews = {
  global: { coins: 4, flag: false }, session: { coins: 9 },
  message: { coins: 12, people: [{ name: 'Alice' }], nullable: null },
};

describe('bounded read-only when evaluation', () => {
  it('reads explicit scopes, nested paths and nullish defaults', () => {
    expect(evaluateWhen('state.global["coins"].value === 4', views)).toBe(true);
    expect(evaluateWhen('state.session["coins"].value === 9', views)).toBe(true);
    expect(evaluateWhen('state.message["people"].value[0].name === "Alice"', views)).toBe(true);
    expect(evaluateWhen('(state.message["missing"].value ?? 3) + 1 === 4 && !state.global["flag"].value', views)).toBe(true);
    expect(evaluateWhen('(state.message["people"].value.length ?? 0) === 0', views)).toBe(true);
    expect(evaluateWhen('(state.message["people"].value["0"] ?? null) === null', views)).toBe(true);
    expect(evaluateWhen('state.message["nullable"].value === null', views)).toBe(true);
    expect(evaluateWhen('state.global["flag"].value ? false : 2 * 3 >= 6', views)).toBe(true);
  });

  it('uses lazy boolean branches and refuses missing values without an explicit fallback', () => {
    expect(evaluateWhen('false && state.message["missing"].value === 0', views)).toBe(false);
    expect(evaluateWhen('true || state.message["missing"].value === 0', views)).toBe(true);
    expect(() => evaluateWhen('state.message["missing"].value === 0', views)).toThrow();
    expect(() => evaluateWhen('state.global["coins"].value', views)).toThrow();
    expect(() => evaluateWhen('1 / 0 > 2', views)).toThrow();
  });

  it.each([
    'process.exit()', 'state.global["coins"].value.toString() === "4"', 'globalThis.value = 1',
    'state.message["__proto__"].value.secret === 1', 'getState(["constructor"]) === 1',
    'state.other["coins"].value === 1', 'state.global["coins"].value === 4; true',
    'state.global["coins"].value == 4', '(() => true)()',
  ])('rejects executable or unsupported syntax: %s', expression => {
    expect(() => evaluateWhen(expression, views)).toThrow();
  });

  it('bounds source size, AST size and state snapshot size', () => {
    expect(() => evaluateWhen(' '.repeat(4096) + 'true', views)).toThrow();
    expect(() => evaluateWhen(Array.from({ length: 140 }, () => 'true').join(' && '), views)).toThrow();
    expect(() => evaluateWhen('true', { ...views, global: { text: 'x'.repeat(1024 * 1024) } })).toThrow();
  });
});
