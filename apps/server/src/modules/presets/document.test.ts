import { promptNode } from '../../testing/fixtures.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { ModelService } from '../models/service.js';
import { PresetService } from './service.js';

let db: DatabaseSync, presets: PresetService;
beforeEach(() => { db = openDatabase(':memory:'); presets = new PresetService(db, new ModelService(db)); });
afterEach(() => db.close());

describe('portable preset documents', () => {
  it.each(['narrative', 'reply_assist'] as const)('rejects malformed EJS on %s import and update', type => {
    const document = presets.toDocument(presets.getDefault(type));
    const saved = presets.create(presets.getDefault(type));
    for (const prompt of ['<% if ( %>', '<%- x..id %>']) {
      promptNode(document.config.nodes, 'main').prompt = prompt;
      expect(() => presets.importDocument(document)).toThrow();
      expect(() => presets.update(saved.id, { config: document.config })).toThrow();
    }
    expect(presets.require(saved.id).revision).toBe(saved.revision);
  });

  it('folds legacy goals into the main prompt on read and import, preserving authored templates', () => {
    const standard = presets.getDefault('reply_assist');
    const main = promptNode(standard.config.nodes, 'main');
    const previousMain = '保留我的帮答提示。';
    const expectedMain = previousMain + '<% if (session.reply.assist.goal.trim()) { %>\n\n当前目标：<%- session.reply.assist.goal %><% } %>';
    main.prompt = previousMain;
    const goal = { ...main, id: 'sessionGoal', name: '当前目标', prompt: '<%- session.reply.assist.goal %>' };
    standard.config.nodes.splice(1, 0, goal);
    const imported = presets.importDocument({ type: standard.type, name: standard.name, config: standard.config });
    // Simulate a v5 workspace saved before the separate goal node was retired.
    db.prepare('UPDATE presets SET config_json=? WHERE id=?').run(JSON.stringify(standard.config), imported.id);
    const saved = presets.require(imported.id);
    expect(saved.config).toEqual(imported.config);
    expect(promptNode(saved.config.nodes, 'main').prompt).toBe(expectedMain);
    expect(saved.config.nodes.some(node => node.id === goal.id)).toBe(false);

    goal.enabled = false;
    expect(promptNode(presets.create({ ...standard, name: 'Disabled goal' }).config.nodes, 'main').prompt).toBe(previousMain);
    goal.prompt = 'My instructions: <%- session.reply.assist.goal %>';
    const custom = presets.create({ ...standard, name: 'Customized goal' });
    expect(custom.config.nodes[1]).toEqual({ ...goal, kind: 'custom' });
    expect(presets.importDocument(presets.toDocument(custom)).config).toEqual(custom.config);
  });

  it('imports a validated document and chooses the first available name suffix', () => {
    const document = presets.toDocument({ ...presets.getDefault(), name: 'Imported' });
    const first = presets.importDocument(document), second = presets.importDocument(document), third = presets.importDocument(document);
    expect([first.name, second.name, third.name]).toEqual(['Imported', 'Imported(1)', 'Imported(2)']);
    expect(new Set([first.id, second.id, third.id]).size).toBe(3);
    expect(first.config).toMatchObject({ schemaVersion: 5, nodes: document.config.nodes });
    expect(first).not.toHaveProperty('config_json');
    presets.delete(second.id);
    expect(presets.importDocument(document).name).toBe('Imported(1)');
    expect(document.name).toBe('Imported');
  });

  it('exports current data without persistence metadata and remains importable', () => {
    const created = presets.create(presets.getDefault());
    const updated = presets.update(created.id, { name: 'Current saved name', description: 'Saved edit' })!;
    const document = presets.toDocument(updated);
    expect(document).toMatchObject({ name: updated.name, description: updated.description, config: { schemaVersion: 5 } });
    expect(Object.keys(document).sort()).toEqual(['config', 'description', 'name', 'type']);
    const imported = presets.importDocument(document);
    expect(imported.name).toBe('Current saved name(1)');
    expect(imported.config).toEqual(updated.config);
  });

  it('rejects invalid document keys and invalid nodes before creating a preset', () => {
    const document = presets.toDocument(presets.getDefault());
    expect(() => presets.importDocument({ ...document, id: 'caller-id' })).toThrow();
    expect(() => presets.importDocument({ ...document, config: { ...document.config, unknown: true } })).toThrow();
    const { type, ...untyped } = document;
    expect(() => presets.importDocument(untyped)).toThrow();
    expect(() => presets.importDocument({ type, name: document.name, config_json: { schemaVersion: 5, nodes: document.config.nodes } })).toThrow();
    expect(() => presets.importDocument({ ...document, apiModelConfigId: 'local-only' })).toThrow();
    document.config.nodes.reverse();
    expect(() => presets.importDocument(document)).toThrow();
    expect(presets.list()).toEqual([]);
  });
});

it.each(['narrative', 'reply_assist'] as const)('rejects retired character nodes and paths throughout %s documents', type => {
  const doc = presets.toDocument(presets.getDefault(type));
  expect(() => presets.importDocument({ ...doc, config: { ...doc.config, schemaVersion: 4 } })).toThrow();
  const node = { id: 'personaInfo', kind: 'custom', role: 'system', enabled: false, name: 'custom', prompt: '' };
  for (const extra of [node, { ...node, id: 'custom', prompt: '<%- x..id %>' },
    { ...node, id: 'custom', prompt: '<% if (true) { %>' }]) {
    expect(() => presets.importDocument({ ...doc, config: { ...doc.config, nodes: [...doc.config.nodes, extra] } })).toThrow();
  }
});
