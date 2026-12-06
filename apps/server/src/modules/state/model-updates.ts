import { StateValidationError } from '@sillyrealms/sdk/state-validation';
import type { JsonValue } from '../../infrastructure/database/connection.js';
import { parseStrictJson } from './strict-json.js';
import { parseStatePath } from './patch.js';

export const MODEL_STATE_TAG = 'sr_ext_state';
export const MODEL_STATE_PROMPT = String.raw`【轮次状态更新】
正文写完后，依据当前 run 字段的值、说明和已有 rules，记录本轮确实发生的变化。没有变化就省略状态块。

有变化时，在正文后用一个 <sr_ext_state>…</sr_ext_state> 数据块汇总，按发生顺序每行写一个 JSON 对象。必填 "path" 和 "value"，可选字符串 "reason" 简述依据。path 从已有 run 根名开始，省略 run. 前缀。对象属性用点号，数组元素用从 0 开始的已有下标，例如“订单[0].菜品[1].数量”。rules 中的 [] 表示任意元素，写入时必须填具体下标。value 填目标位置的新值。增删元素时替换整个数组。块内直接写 JSON 行，字符串里的换行和尖括号分别写成 \n、\u003c、\u003e。`;

export type ModelUpdateIssue = { block: number; line: number; code: string };

function parseModelUpdate(line: string, allowedRoots: ReadonlySet<string>) {
  const row = parseStrictJson(line);
  if (row === null || typeof row !== 'object' || Array.isArray(row) ||
      typeof row.path !== 'string' || !Object.hasOwn(row, 'value') ||
      (Object.hasOwn(row, 'reason') && typeof row.reason !== 'string') ||
      Object.keys(row).some(key => key !== 'path' && key !== 'value' && key !== 'reason')) {
    return { error: 'INVALID_STATE_UPDATE' } as const;
  }
  const root = parseStatePath(row.path, 'run')[0]!;
  if (!allowedRoots.has(root)) return { error: 'STATE_ROOT_NOT_WRITABLE' } as const;
  return { update: { path: row.path, value: row.value as JsonValue } } as const;
}

/** A rejected physical line never advances the candidate for subsequent lines or blocks. */
export function foldModelUpdates(blocks: readonly string[], roots: readonly string[],
  apply: (update: { path: string; value: JsonValue }) => void) {
  const allowedRoots = new Set(roots);
  const issues: ModelUpdateIssue[] = [];
  let accepted = 0;
  for (const [blockIndex, block] of blocks.entries()) {
    for (const [lineIndex, line] of block.split(/\r?\n/u).entries()) {
      if (!line.trim()) continue;
      let code: string;
      try {
        const parsed = parseModelUpdate(line, allowedRoots);
        if (parsed.update) {
          apply(parsed.update);
          accepted++;
          continue;
        }
        code = parsed.error;
      } catch (error) {
        if (error instanceof SyntaxError) code = 'INVALID_JSON';
        else if (error instanceof StateValidationError) code = error.code;
        else throw error;
      }
      issues.push({ block: blockIndex + 1, line: lineIndex + 1, code });
    }
  }
  const status = issues.length ? (accepted ? 'partial_success' : 'invalid_updates') : (accepted ? 'success' : 'no_updates');
  return { status, accepted, issues };
}
