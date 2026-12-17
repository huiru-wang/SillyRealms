import {useContext, useLayoutEffect, useRef} from 'react';
import {ErrorReporterContext} from '../error-notification';
import type {AppLocale} from '../locale';
import type {Bindings} from './capabilities';
import type {SessionView} from '../stage-contract';
type CommandBindings = Omit<Bindings,'command'|'lifetime'> & {session: SessionView | null};

export type CommandText = string | {default: string; translations?: Partial<Record<AppLocale,string>>};
export type CommandCall = CommandBindings & {rawArgs: string; signal: AbortSignal};
export type SessionCommand = {
  id: string; title: CommandText; description?: CommandText; placeholder?: CommandText; color?: string;
  /** @deprecated Use placeholder for the command argument hint. */
  usage?: CommandText;
  disabledReason?: CommandText;
  execute(call: CommandCall): void | Promise<void>;
};
export type CommandOwner = {kind: 'system' | 'world' | 'plugin'; id: string};
type BindCapabilities = (id:string, signal:AbortSignal) => CommandBindings;
export function commandText(value: CommandText | undefined, locale: string) {
  if (!value || typeof value === 'string') return value?.trim() ?? '';
  return value.translations?.[locale as AppLocale]?.trim() || value.default.trim();
}
export type RegisteredCommand = {
  owner: CommandOwner; key: string; definition: SessionCommand; bind: BindCapabilities; active?: AbortController;
};

export class CommandDirectory {
  private entries = new Map<string,RegisteredCommand>();
  private snapshot: RegisteredCommand[] = [];
  private listeners = new Set<() => void>();
  read = () => this.snapshot;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private changed() {
    this.snapshot = [...this.entries.values()];
    this.listeners.forEach(listener => listener());
  }
  register(owner:CommandOwner, definition:SessionCommand, bind:BindCapabilities) {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(definition.id) || !commandText(definition.title,'') || typeof definition.execute !== 'function')
      throw Error('Invalid command: '+definition.id);
    const key = '/' + [owner.kind, encodeURIComponent(owner.id), definition.id].join('/');
    if (this.entries.has(key)) throw Error('Duplicate command: '+key);
    const entry = {key,owner,definition,bind};
    this.entries.set(key, entry);
    this.changed();
    return entry;
  }
  update(entry:RegisteredCommand, definition:SessionCommand) {
    const previous = entry.definition;
    entry.definition = definition;
    if (JSON.stringify(previous) !== JSON.stringify(definition)) this.changed();
  }
  remove(entry:RegisteredCommand) {
    if (!this.has(entry)) return;
    this.entries.delete(entry.key);
    entry.active?.abort();
    this.changed();
  }
  has(entry:RegisteredCommand) { return this.entries.get(entry.key) === entry; }
  async execute(entry:RegisteredCommand, rawArgs:string) {
    if (!this.has(entry) || entry.active || entry.definition.disabledReason) throw Error('sessions:commandUnavailable');
    const controller = new AbortController();
    entry.active = controller;
    this.changed();
    try {
      const {signal} = controller;
      const cancelled = new Promise<never>((_,reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {once:true});
      });
      await Promise.race([cancelled, Promise.resolve().then(() => {
        signal.throwIfAborted();
        return entry.definition.execute({rawArgs,signal,...entry.bind(entry.definition.id,signal)});
      })]);
    } finally {
      controller.abort();
      entry.active = undefined;
      this.changed();
    }
  }
  close() { for (const entry of this.entries.values()) this.remove(entry); }
}

// The module loader supplies the session's directory and the importing module's owner.
export function bindCommandHook(directory:CommandDirectory, owner:CommandOwner, capabilities:BindCapabilities) {
  return function useBoundCommand(definition:SessionCommand) {
    const report = useContext(ErrorReporterContext);
    const registered = useRef<RegisteredCommand | undefined>(undefined);
    useLayoutEffect(() => {
      try { registered.current = directory.register(owner, definition, capabilities); }
      catch (cause) { if (!report) throw cause; report(String(cause)); }
      return () => {
        if (registered.current) directory.remove(registered.current);
        registered.current = undefined;
      };
    }, [definition.id]);
    useLayoutEffect(() => { if (registered.current) directory.update(registered.current, definition); });
  };
}
// Non-session surfaces can render the same component without registering a command.
export function useSRCommand(_definition:SessionCommand): void {}
