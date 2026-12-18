import type { TransactionRunner } from '../../../infrastructure/database/transaction.js';
import { AppError } from '../../../platform/errors.js';
import type { AgentCatalog } from '../service.js';

export function createPresetOperations(
  agents: AgentCatalog,
  count: (id: string) => number,
  transaction: TransactionRunner,
) {
  function detail(id: string) {
    const item = agents.detail(id);
    const referenceCount = count(id);
    return { ...item, referenceCount, deletable: item.deletable && referenceCount === 0 };
  }
  return {
    detail,
    create: (value: unknown) => transaction(() => detail(agents.create(value))),
    copy: (id: string, value?: unknown) =>
      transaction(() => {
        const source = agents.detail(id);
        return detail(agents.create(value ?? source.definition));
      }),
    update: (id: string, input: { definition: unknown; expectedRevision: number; expectedReferenceCount?: number }) =>
      transaction(() => {
        const references = count(id);
        if (
          (input.expectedReferenceCount !== undefined && input.expectedReferenceCount !== references) ||
          (references > 1 && input.expectedReferenceCount === undefined)
        )
          throw new AppError('RESOURCE_CONFLICT');
        agents.update(id, input.definition, input.expectedRevision);
        return detail(id);
      }),
    delete: (id: string, revision: number) =>
      transaction(() => {
        if (count(id) > 0) throw new AppError('REFERENCE_CONFLICT');
        agents.delete(id, revision);
        return { deleted: true };
      }),
  };
}
