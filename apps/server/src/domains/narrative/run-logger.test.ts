import { describe, expect, it, vi } from 'vitest';
import { createRunLogger } from './run-logger.js';

describe('request cards', () => {
  it('flushes each run once, including interleaved and late observations', () => {
    const cards: string[] = [];
    const first = createRunLogger({runId:'first',sessionId:'s'}, card => cards.push(card));
    const second = createRunLogger({runId:'second',sessionId:'t'}, card => cards.push(card));
    first.event('user', 'one');
    first.round();
    second.round();
    expect(cards).toEqual([]);
    second.finish('run.completed');
    first.round();
    first.finish('run.stopped','cancelled');
    first.event('late');
    first.finish('duplicate');
    expect(cards).toHaveLength(2);
    expect(cards[0]).toMatch(/run second.*第 1 轮.*run.completed.*1 轮/su);
    expect(cards[0]).not.toContain('first');
    expect(cards[1]).toMatch(/run first.*第 1 轮.*第 2 轮.*run.stopped.*2 轮.*cancelled/su);
    expect(cards[1]).not.toMatch(/second|late|duplicate/);
  });

  it('bounds previews and escapes control characters without exposing credentials', () => {
    const sink = vi.fn();
    const log = createRunLogger({runId:'r',sessionId:'s'},sink);
    log.event('input','before resolving k-secret');
    log.protect('k-secret');
    const data = { headers:{Authorization:'header-value'}, ids:['keeper'], content:'prefix k-secret\n\u001b[31m\u2028' + '灯'.repeat(500),
      token:3, what:'kept', toJSON(){ return 'bypass'; } };
    log.event('tool.result','read_materials',data);
    log.finish('run.completed');
    const card: string = sink.mock.calls[0]![0];
    expect(card).toContain('[REDACTED]');
    expect(card).toContain('keeper');
    expect(card).toContain('"token":3');
    expect(card).toContain('…');
    expect(card).not.toMatch(/header-value|k-secret|bypass|\u001b|\u2028/u);
    expect(card).not.toContain('灯'.repeat(181));
    expect(data.headers.Authorization).toBe('header-value');
  });

  it('isolates bad fields, circular objects, and throwing or rejecting sinks', async () => {
    const sink = vi.fn(async () => { throw Error('offline'); });
    const log = createRunLogger({runId:'r',sessionId:'s'},sink);
    const data = {get bad(){ throw Error('bad'); }, self:{}};
    data.self = data;
    log.event('tool.call',data);
    log.event('tool.result',new Proxy({}, {ownKeys(){ throw Error('bad'); }}));
    log.finish('done');
    await new Promise(resolve => setImmediate(resolve));
    expect(sink).toHaveBeenCalledOnce();
    expect(sink.mock.calls[0]).toEqual([expect.stringMatching(/Unserializable.*Circular/su)]);
    expect(() => createRunLogger({runId:'r',sessionId:'s'},() => {throw Error('offline');}).finish('done')).not.toThrow();
  });
});
