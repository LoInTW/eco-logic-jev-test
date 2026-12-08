import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import type { ApiResponse, StateView } from '../src/shared/types';
import { buildApp } from '../src/server/app';
import type { JevAdapter, JevRequest, JevResponse } from '../src/server/jev/adapter';
import { MockJevAdapter } from '../src/server/jev/mockAdapter';

const dirs: string[] = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function setup(adapter: JevAdapter = new MockJevAdapter()) {
  const dataDir = mkdtempSync(join(tmpdir(), 'eco-logic-'));
  dirs.push(dataDir);
  return { app: buildApp({ dataDir, adapter }), dataDir };
}

type View = ApiResponse<StateView & { step?: unknown }>;

/** Fake JEV that always answers WAIT and reports usage. */
class FixedAdapter implements JevAdapter {
  readonly name = 'fixed';
  calls = 0;
  constructor(private readonly behaviour: 'ok' | 'throw' | 'garbage' = 'ok') {}
  async complete(_req: JevRequest): Promise<JevResponse> {
    this.calls += 1;
    if (this.behaviour === 'throw') throw new Error('network down');
    if (this.behaviour === 'garbage') return { answers: { action: { type: 'refusal' } }, usage: null, model: 'fixed' };
    return { answers: { action: { type: 'choice', choice: 'WAIT', confidence: 1 } }, usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, totalTokensSource: 'reported' }, model: 'fixed' };
  }
}

describe('API', () => {
  it('GET /api/state returns the level 1 initial state', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: '/api/state' });
    const body = res.json() as View;
    assert.equal(res.statusCode, 200);
    assert.equal(body.data?.state.level, 1);
    assert.equal(body.data?.run.modelCalls, 0);
  });

  it('POST /api/action (manual) executes exactly one action', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'POST', url: '/api/action', payload: { mode: 'manual', action: 'MOVE_RIGHT' } });
    const body = res.json() as View;
    assert.equal(body.data?.state.tick, 1);
    assert.deepEqual(body.data?.state.player, { x: 2, y: 6 });
    assert.equal(body.data?.run.modelCalls, 0, 'manual actions do not use the model budget');
  });

  it('rejects invalid bodies with 400', async () => {
    const { app } = setup();
    const bad = await app.inject({ method: 'POST', url: '/api/action', payload: { mode: 'manual', action: 'FLY' } });
    assert.equal(bad.statusCode, 400);
    const missing = await app.inject({ method: 'POST', url: '/api/action', payload: { mode: 'manual' } });
    assert.equal(missing.statusCode, 400);
    const level = await app.inject({ method: 'POST', url: '/api/reset', payload: { level: 3 } });
    assert.equal(level.statusCode, 400);
  });

  it('POST /api/reset switches level and restarts the run', async () => {
    const { app } = setup();
    await app.inject({ method: 'POST', url: '/api/action', payload: { mode: 'manual', action: 'MOVE_RIGHT' } });
    const res = await app.inject({ method: 'POST', url: '/api/reset', payload: { level: 2 } });
    const body = res.json() as View;
    assert.equal(body.data?.state.level, 2);
    assert.equal(body.data?.state.tick, 0);
  });

  it('solves both levels with the mock JEV and writes runs.json + report.json', async () => {
    const { app, dataDir } = setup();
    for (const level of [1, 2] as const) {
      await app.inject({ method: 'POST', url: '/api/reset', payload: { level } });
      let view: View | null = null;
      for (let i = 0; i < 20; i += 1) {
        view = (await app.inject({ method: 'POST', url: '/api/action', payload: { mode: 'jev' } })).json() as View;
        if (view.data?.state.status !== 'playing') break;
      }
      assert.equal(view?.data?.state.status, 'won', `level ${level} should be won`);
    }
    const report = JSON.parse(readFileSync(join(dataDir, 'report.json'), 'utf8'));
    assert.equal(report.levels['1'].wins, 1);
    assert.equal(report.levels['2'].wins, 1);
    assert.equal(report.usage.total.calls, 22);
    assert.equal(report.usage.total.callsWithoutUsage, 22, 'mock adapter never invents tokens');
    const runs = JSON.parse(readFileSync(join(dataDir, 'runs.json'), 'utf8'));
    assert.equal(runs.runs.length, 2);
    assert.ok(runs.runs[0].steps[0].analysis);
  });

  it('enforces the 20-call budget per level and records usage from the adapter', async () => {
    const adapter = new FixedAdapter('ok');
    const { app, dataDir } = setup(adapter);
    for (let i = 0; i < 20; i += 1) {
      const r = await app.inject({ method: 'POST', url: '/api/action', payload: { mode: 'jev' } });
      assert.equal(r.statusCode, 200);
    }
    const blocked = await app.inject({ method: 'POST', url: '/api/action', payload: { mode: 'jev' } });
    assert.equal(blocked.statusCode, 409);
    assert.equal(adapter.calls, 20);
    const usage = JSON.parse(readFileSync(join(dataDir, 'usage.json'), 'utf8'));
    assert.equal(usage.records.length, 20);
    assert.equal(usage.records[0].inputTokens, 100);
    const report = JSON.parse(readFileSync(join(dataDir, 'report.json'), 'utf8'));
    assert.equal(report.runs[0].result, 'budget_exhausted');
    assert.equal(report.usage.byLevel['1'].totalTokens, 2400);
    assert.equal(report.usage.byLevel['2'].calls, 0);
  });

  it('records failed requests and unparseable answers without executing an action', async () => {
    for (const behaviour of ['throw', 'garbage'] as const) {
      const { app, dataDir } = setup(new FixedAdapter(behaviour));
      const body = (await app.inject({ method: 'POST', url: '/api/action', payload: { mode: 'jev' } })).json() as View;
      assert.equal(body.data?.state.tick, 0);
      assert.equal(body.data?.lastStep?.action, null);
      assert.ok(body.data?.lastStep?.error);
      const usage = JSON.parse(readFileSync(join(dataDir, 'usage.json'), 'utf8'));
      assert.equal(usage.records[0].success, behaviour !== 'throw');
    }
  });

  it('returns 404 envelope for unknown API routes', async () => {
    const { app, dataDir } = setup();
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    assert.equal(res.statusCode, 404);
    assert.equal(existsSync(join(dataDir, 'report.json')), false);
  });
});
