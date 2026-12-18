import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';
import { AppError } from '../../platform/errors.js';
import { AgentRegistry, parseAgent } from './definitions.js';
import { DefinitionRepository } from './repository.js';

const standardId = 'narrative';

type LocalExtensions = {
  tools: readonly { id: string }[];
};
type Position = { id: string; updatedAt: number };
type Summary = Position & { name: string; editable: boolean; isDefault: boolean };
// Match SQLite's BINARY tie-breaker across the file-backed and database-backed entries.
const compare = (a: Position, b: Position) =>
  b.updatedAt - a.updatedAt || Buffer.compare(Buffer.from(b.id), Buffer.from(a.id));
export class AgentCatalog extends AgentRegistry {
  readonly #fileTimes: Map<string, number>;
  readonly #stored: DefinitionRepository;
  constructor(
    db: DatabaseSync,
    initial: readonly { id: string; document: unknown; updatedAt?: number }[],
    private readonly readDefault: () => string,
    private readonly local: LocalExtensions,
  ) {
    const files = initial.filter((entry) => entry.id !== standardId);
    super(files);
    this.#fileTimes = new Map(files.map((item) => [item.id, item.updatedAt ?? 0]));
    this.#stored = new DefinitionRepository(db);
    // The distributed document only seeds a missing record. Saved revisions own all subsequent reads.
    const [standard, duplicate] = initial.filter((entry) => entry.id === standardId);
    if (duplicate) throw new AppError('INVALID_REQUEST', 'Duplicate agent ID: ' + standardId);
    if (standard) this.#stored.seed(this.validateDraft(standard.document, standardId));
  }

  override register(document: unknown, expectedId?: string) {
    if (document && typeof document === 'object' && 'id' in document && document.id === standardId)
      throw new AppError('INVALID_REQUEST', 'Reserved agent ID: ' + standardId);
    return super.register(document, expectedId);
  }

  defaultId() {
    return this.readDefault();
  }

  override require(id: string, ...contributions: unknown[]) {
    const registered = this.validate(...contributions).get(id);
    const stored = this.#stored.get(id);
    if (registered && stored) throw new AppError('RESOURCE_CONFLICT');
    const definition = registered ?? stored?.definition;
    if (!definition) throw new AppError('INVALID_REQUEST', 'Unavailable agent: ' + id);
    return definition;
  }

  extensions() {
    return {
      tools: [...this.local.tools, ...this.toolIds.map((id) => ({ id }))],
    };
  }

  validateDraft(value: unknown, id?: string) {
    const definition = parseAgent(value, id);
    const { tools } = this.extensions();
    if (definition.tools.some((key) => !tools.some((t) => t.id === key)))
      throw new AppError('INVALID_REQUEST', 'Unavailable tool');
    return definition;
  }

  summaries(id: string | undefined, limit: number, before?: Position) {
    const defaultId = this.defaultId();
    const items: Summary[] = this.#stored
      .summaries(id, limit, before)
      .map((item) => ({ ...item, editable: true, isDefault: item.id === defaultId }));
    for (const item of this.validate().values()) {
      if (id !== undefined && id !== item.id) continue;
      const row = {
        id: item.id,
        name: item.name,
        updatedAt: this.#fileTimes.get(item.id) ?? 0,
        editable: false,
        isDefault: item.id === defaultId,
      };
      if (!before || compare(row, before) > 0) items.push(row);
    }
    return items.sort(compare).slice(0, limit);
  }

  detail(id: string) {
    const builtin = this.validate().get(id);
    const item = builtin
      ? { definition: builtin, revision: 1, updatedAt: this.#fileTimes.get(id) ?? 0 }
      : this.#stored.get(id);
    if (!item) throw new AppError('NOT_FOUND');
    const isDefault = this.defaultId() === id;
    const instructionsEditable = !builtin && id !== standardId;
    return {
      ...item,
      editable: !builtin,
      instructionsEditable,
      deletable: !builtin && id !== standardId && !isDefault,
      isDefault,
    };
  }

  create(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AppError('INVALID_REQUEST');
    const id = randomUUID();
    this.#stored.create(this.validateDraft({ ...value, id }, id));
    return id;
  }

  update(id: string, value: unknown, revision: number) {
    const current = this.detail(id);
    if (!current.editable) throw new AppError('INVALID_REQUEST');
    const next = this.validateDraft(value, id);
    if (!current.instructionsEditable && !isDeepStrictEqual(next.instructions, current.definition.instructions))
      throw new AppError('INVALID_REQUEST', 'Copy this preset to edit its instructions');
    this.#stored.update(next, revision);
  }

  delete(id: string, revision: number) {
    if (!this.detail(id).deletable) throw new AppError('RESOURCE_CONFLICT');
    this.#stored.delete(id, revision);
  }
}
