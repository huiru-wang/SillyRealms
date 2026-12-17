import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { AppError } from '../../platform/errors.js';
import { AgentRegistry, parseAgent } from './definitions.js';
import { DefinitionRepository } from './repository.js';

type LocalExtensions = {
  providers: readonly { id: string; variables: readonly string[] }[];
  tools: readonly { id: string }[];
};
type Position = { id: string; updatedAt: number };
type Summary = Position & { name: string; editable: boolean; isDefault: boolean };
// Match SQLite's BINARY tie-breaker across the file-backed and database-backed entries.
const compare = (a: Position, b: Position) =>
  b.updatedAt - a.updatedAt || Buffer.compare(Buffer.from(b.id), Buffer.from(a.id));
export class AgentCatalog extends AgentRegistry {
  readonly #fileTimes: Map<string, number>;
  readonly #personal: DefinitionRepository;
  constructor(
    db: DatabaseSync,
    initial: readonly { id: string; document: unknown; updatedAt?: number }[],
    private readonly readDefault: () => string,
    private readonly local: LocalExtensions,
  ) {
    super(initial);
    this.#fileTimes = new Map(initial.map((item) => [item.id, item.updatedAt ?? 0]));
    this.#personal = new DefinitionRepository(db);
  }
  defaultId() {
    return this.readDefault();
  }

  override require(id: string, ...contributions: unknown[]) {
    const registered = this.validate(...contributions).get(id);
    const personal = this.#personal.get(id);
    if (registered && personal) throw new AppError('RESOURCE_CONFLICT');
    const definition = registered ?? personal?.definition;
    if (!definition) throw new AppError('INVALID_REQUEST', 'Unavailable agent: ' + id);
    return definition;
  }

  extensions() {
    return {
      providers: [...this.local.providers, ...this.providerDescriptions],
      tools: [...this.local.tools, ...this.toolIds.map((id) => ({ id }))],
    };
  }

  validateDraft(value: unknown, id?: string) {
    const definition = parseAgent(value, id);
    const { providers, tools } = this.extensions();
    if (
      definition.contextProviders.some((key) => !providers.some((p) => p.id === key)) ||
      definition.tools.some((key) => !tools.some((t) => t.id === key))
    )
      throw new AppError('INVALID_REQUEST', 'Unavailable provider or tool');
    return definition;
  }

  summaries(id: string | undefined, limit: number, before?: Position) {
    const defaultId = this.defaultId();
    const items: Summary[] = this.#personal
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
      : this.#personal.get(id);
    if (!item) throw new AppError('NOT_FOUND');
    return {
      ...item,
      editable: !builtin,
      isDefault: this.defaultId() === id,
    };
  }

  create(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AppError('INVALID_REQUEST');
    const id = randomUUID();
    this.#personal.create(this.validateDraft({ ...value, id }, id));
    return id;
  }

  update(id: string, value: unknown, revision: number) {
    if (!this.detail(id).editable) throw new AppError('INVALID_REQUEST');
    this.#personal.update(this.validateDraft(value, id), revision);
  }

  delete(id: string, revision: number) {
    if (!this.detail(id).editable || this.defaultId() === id) throw new AppError('RESOURCE_CONFLICT');
    this.#personal.delete(id, revision);
  }
}
