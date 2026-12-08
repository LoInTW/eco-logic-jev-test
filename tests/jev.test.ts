import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HttpJevAdapter, extractUsage, getPath, redactSecret, type HttpAdapterConfig } from '../src/server/jev/httpAdapter';
import { buildJevRequest, buildQuestions, describeSituation, parseAnswers, projectWaiting } from '../src/server/jev/prompt';
import { replay } from '../src/server/game/simulation';
import { createLevel } from '../src/server/game/levels';
import { normalizePrefix } from '../src/server/config';
import { summarizeUsage, type UsageRecord } from '../src/server/usage';

describe('parseAnswers', () => {
  const choice = (c: string, confidence = 0.9) => ({ type: 'choice', choice: c, confidence });

  it('accepts a valid action and describes factor / prediction', () => {
    const r = parseAnswers({ factor: choice('WATER_LEVEL'), prediction: choice('WATER_RISES'), action: choice('WAIT') });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.decision.action, 'WAIT');
      assert.match(r.decision.analysis, /WATER_LEVEL/);
      assert.match(r.decision.prediction, /WATER_RISES/);
    }
  });

  it('still executes the action when an optional answer is missing', () => {
    const r = parseAnswers({ action: choice('MOVE_LEFT') });
    assert.equal(r.ok, true);
  });

  it('rejects missing, refused or unknown actions', () => {
    assert.equal(parseAnswers({}).ok, false);
    assert.equal(parseAnswers({ action: { type: 'refusal' } }).ok, false);
    assert.equal(parseAnswers({ action: choice('JUMP') }).ok, false);
    assert.equal(parseAnswers('nope').ok, false);
  });
});

describe('buildJevRequest', () => {
  it('sends structured state and three choice questions', () => {
    const req = buildJevRequest({ state: createLevel(1), callsUsed: 0, maxCalls: 20, recentSteps: [] });
    assert.deepEqual(Object.keys(req.questions), ['factor', 'prediction', 'action']);
    assert.deepEqual(Object.keys(req.questions.action.criteria), ['MOVE_LEFT', 'MOVE_RIGHT', 'INTERACT', 'WAIT']);
    assert.equal(req.state.level, 1);
    assert.ok(Array.isArray(req.state.map));
  });
});

describe('normalizePrefix', () => {
  it('adds the space after a trimmed auth scheme', () => {
    assert.equal(normalizePrefix('Bearer'), 'Bearer ');
    assert.equal(normalizePrefix('Bearer '), 'Bearer ');
    assert.equal(normalizePrefix(''), '');
  });
});

describe('usage extraction (no estimation)', () => {
  const paths = { input: 'u.in', output: 'u.out', total: 'u.total' };

  it('reads usage only from the configured response paths', () => {
    assert.deepEqual(extractUsage({ u: { in: 10, out: 5, total: 15 } }, paths), {
      inputTokens: 10, outputTokens: 5, totalTokens: 15, totalTokensSource: 'reported',
    });
  });

  it('marks the total as a sum when the API reports only input and output', () => {
    const usage = extractUsage({ u: { in: 10, out: 5 } }, paths);
    assert.equal(usage?.totalTokens, 15);
    assert.equal(usage?.totalTokensSource, 'sum_of_reported');
  });

  it('returns null when usage is missing, unconfigured or malformed', () => {
    assert.equal(extractUsage({}, paths), null);
    assert.equal(extractUsage({ u: { in: 10, out: 5 } }, { input: null, output: null, total: null }), null);
    assert.equal(extractUsage({ u: { in: '10', out: -1 } }, paths), null);
  });

  it('keeps partially reported usage without filling gaps', () => {
    assert.deepEqual(extractUsage({ u: { total: 42 } }, paths), {
      inputTokens: null, outputTokens: null, totalTokens: 42, totalTokensSource: 'reported',
    });
    assert.deepEqual(extractUsage({ u: { in: 7 } }, paths), {
      inputTokens: 7, outputTokens: null, totalTokens: null, totalTokensSource: null,
    });
  });

  it('redacts the API key from error text', () => {
    assert.equal(redactSecret('bad key sk-123 here', 'sk-123'), 'bad key [REDACTED] here');
  });

  it('resolves array indexes in paths', () => {
    assert.equal(getPath({ a: [{ b: 'x' }] }, 'a.0.b'), 'x');
  });
});

describe('HttpJevAdapter', () => {
  const config: HttpAdapterConfig = {
    url: 'https://jev.example/api', apiKey: 'secret', model: 'jev-1', timeoutMs: 1000,
    authHeader: 'Authorization', authPrefix: 'Bearer ', answersPath: 'answers', modelPath: 'model',
    usagePaths: { input: 'usage.input_tokens', output: 'usage.output_tokens', total: null },
  };

  it('sends the key only as a header and maps answers, model and usage', async () => {
    let sentInit: RequestInit | undefined;
    const fakeFetch = (async (_url: string, init?: RequestInit) => {
      sentInit = init;
      return new Response(JSON.stringify({ model: 'jev-1.14.0', answers: { action: { type: 'choice', choice: 'WAIT', confidence: 1 } }, usage: { input_tokens: 3, output_tokens: 4 } }), { status: 200 });
    }) as typeof fetch;
    const res = await new HttpJevAdapter(config, fakeFetch).complete({ state: {}, questions: {} });
    assert.deepEqual(res.answers, { action: { type: 'choice', choice: 'WAIT', confidence: 1 } });
    assert.equal(res.model, 'jev-1.14.0');
    const sent = JSON.parse(String(sentInit?.body));
    assert.deepEqual(Object.keys(sent), ['model', 'state', 'questions']);
    assert.deepEqual(res.usage, { inputTokens: 3, outputTokens: 4, totalTokens: 7, totalTokensSource: 'sum_of_reported' });
    assert.equal((sentInit?.headers as Record<string, string>).Authorization, 'Bearer secret');
    assert.ok(!String(sentInit?.body).includes('secret'));
  });

  it('throws on HTTP errors without leaking the key echoed by the API', async () => {
    const fakeFetch = (async () => new Response('invalid key: secret', { status: 401 })) as typeof fetch;
    await assert.rejects(new HttpJevAdapter(config, fakeFetch).complete({ state: {}, questions: {} }), (err: Error) => {
      assert.match(err.message, /401/);
      assert.ok(!err.message.includes('secret'));
      return true;
    });
  });
});

describe('summarizeUsage', () => {
  const base: Omit<UsageRecord, 'id' | 'level' | 'success' | 'inputTokens' | 'outputTokens' | 'totalTokens' | 'usageReported'> = {
    timestamp: '2026-01-01T00:00:00.000Z', runId: 'r', adapter: 'http', model: 'm', error: null, durationMs: 1, totalTokensSource: 'reported',
  };
  const rec = (id: number, level: 1 | 2, success: boolean, tokens: [number, number, number] | null): UsageRecord => ({
    ...base, id, level, success, usageReported: tokens !== null,
    inputTokens: tokens?.[0] ?? null, outputTokens: tokens?.[1] ?? null, totalTokens: tokens?.[2] ?? null,
  });

  it('aggregates per level and in total', () => {
    const s = summarizeUsage([rec(1, 1, true, [10, 2, 12]), rec(2, 1, false, null), rec(3, 2, true, [5, 1, 6]), rec(4, 2, true, null)]);
    assert.deepEqual(s.byLevel['1'], { calls: 2, successfulCalls: 1, failedCalls: 1, callsWithoutUsage: 0, inputTokens: 10, outputTokens: 2, totalTokens: 12 });
    assert.equal(s.byLevel['2'].callsWithoutUsage, 1);
    assert.equal(s.total.calls, 4);
    assert.equal(s.total.totalTokens, 18);
  });
});

describe('describeSituation', () => {
  const stepLog = (index: number, action: 'MOVE_RIGHT' | 'WAIT', events: string[]) => ({
    index, timestamp: '', source: 'jev' as const, tickBefore: index, action, analysis: null, prediction: null,
    rawText: null, error: null, events, statusAfter: 'playing' as const,
  });

  it('lists devices within reach as plain facts', () => {
    const far = describeSituation(createLevel(1), []);
    assert.match(far[0], /nothing/);
    const near = describeSituation({ ...createLevel(1), player: { x: 3, y: 6 } }, []);
    assert.match(near[0], /Valve at \(4,6\), closed/);
  });

  it('reports when the last action had no effect and counts repeats', () => {
    const blocked = ['Player is blocked moving right.'];
    const lines = describeSituation(createLevel(2), [stepLog(1, 'WAIT', ['Player waits.']), stepLog(2, 'MOVE_RIGHT', blocked), stepLog(3, 'MOVE_RIGHT', blocked)]);
    assert.ok(lines.some((l) => /MOVE_RIGHT had NO effect/.test(l)));
    assert.ok(lines.some((l) => /2 times in a row/.test(l)));
    assert.ok(lines.some((l) => /No environmental process is active/.test(l)));
  });
});

describe('action options with simulated outcomes', () => {
  const l2Lit = replay(createLevel(2), ['MOVE_RIGHT', 'MOVE_RIGHT', 'MOVE_RIGHT', 'INTERACT', 'WAIT']);

  it('marks fatal actions explicitly', () => {
    assert.match(buildQuestions(l2Lit).action.criteria.MOVE_RIGHT, /^FATAL/);
  });

  it('describes the next tick and what happens if the player keeps waiting', () => {
    const wait = buildQuestions(l2Lit).action.criteria.WAIT;
    assert.match(wait, /Ice at \(7,8\) is melting/);
    assert.match(wait, /crate lost forever/);
    assert.match(projectWaiting(createLevel(2)), /nothing else changes/);
  });

  it('does not change the real state when computing outcomes', () => {
    const before = JSON.stringify(l2Lit);
    buildQuestions(l2Lit);
    assert.equal(JSON.stringify(l2Lit), before);
  });
});
