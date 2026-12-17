import {createAgent,emptyUsage} from '../../agent/index.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createServices } from '../../../app/services.js';
import { openDatabase } from '../../../infrastructure/database/connection.js';
import { bindTransaction } from '../../../infrastructure/database/transaction.js';
import { EventHub } from '../../../infrastructure/events/event-hub.js';
import { createContextService } from '../../context/index.js';
import { createImportWorld } from '../../worlds/index.js';
import { createSessionUsecase } from './create.js';

it('binds each driving scene to its opening, then uses the saved lesson across restarts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sr-driving-openings-'));
  const path = join(root, 'workspace.db');
  const worldId = 'sr-world-driving-lesson';
  const scenes = [
    ['harbor', '泊入 03 号位并停稳'],
    ['s-course', '沿桶阵通过 S 弯，在出口停稳'],
  ] as const;
  let db = openDatabase(path);
  try {
    const services = createServices(db, root);
    services.settings.ensure({ defaultApiModelConfigId: null });
    const bytes = await services.initialWorlds.find(world => world.id === worldId)!.readBytes();
    const world = await createImportWorld(services)({ format: 'zip', bytes });
    expect(world.stateDefinition).not.toHaveProperty('run');
    const create = createSessionUsecase({ ...services, events: new EventHub(), transaction: bindTransaction(db) });
    for (const [openingId] of scenes) {
      const result = create({ id: openingId, worldId, userCharacterId: 'brother', openingId, runtimeConfig: {} });
      expect(result.item.runtimeConfig.openingId).toBe(openingId);
      expect(result.opening.message.content).toBe(services.worlds.requireOpening(worldId, openingId).content);
      expect(() => services.sessions.update(openingId, {
        runtimeConfig: { openingId: 'other' } as never,
      })).toThrow();
    }
    db.close();
    db = openDatabase(path);
    const restored = createServices(db, root);
    const context = createContextService(restored);
    const prompt=async(id:string)=>{
      const signal=new AbortController().signal;
      const session=restored.sessions.require(id);
      const prepared=await context.prepareTurn({session,threadId:'main',throughEntryId:session.tipEntryId,input:'向右看。',
        definition:restored.agents.require(session.runtimeConfig.agentId),signal});
      const agent=createAgent(restored.registry,restored.catalog.requireChat('openai','gpt-4o'),async()=>'test');
      const {messages}=await context.buildMessages(prepared,{agent,signal,stats:{usage:emptyUsage()}});
      return messages.map(message=>'content' in message ? message.content:'').join('\n');
    };
    for (const [id, task] of scenes) {
      expect(restored.sessions.require(id).runtimeConfig.openingId).toBe(id);
      expect(await prompt(id)).toContain('"任务":"' + task + '"');
      const snapshot = restored.state.requireSession(id);
      restored.sessions.setState(id, { ...snapshot, lesson: { observed: { 上次所见: { 前方: '已观察路口' } } } });
      const resumed = await prompt(id);
      expect(resumed).toContain('已观察路口');
      expect(resumed).not.toContain('"任务":"' + task + '"');
    }
    expect(db.prepare('SELECT count(*) AS n FROM run_data').get()?.n).toBe(0);
    expect(db.prepare('SELECT count(*) AS n FROM runs').get()?.n).toBe(scenes.length);
  } finally {
    if (db.isOpen) db.close();
    await rm(root, { recursive: true, force: true });
  }
});
