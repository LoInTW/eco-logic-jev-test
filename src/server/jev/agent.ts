import { MAX_MODEL_CALLS_PER_LEVEL, type StepLog } from '../../shared/types';
import type { GameSession } from '../game/session';
import type { UsageStore } from '../usage';
import type { JevAdapter, JevResponse } from './adapter';
import { buildJevRequest, parseAnswers } from './prompt';

const HISTORY_WINDOW = 6;

export interface AgentDeps {
  readonly session: GameSession;
  readonly adapter: JevAdapter;
  readonly usage: UsageStore;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * One JEV decision cycle:
 *   1. read the current state  2-3. JEV analyses + predicts (inside the model output)
 *   4. JEV returns one action   5. the game executes it.
 * Every request actually sent is written to usage.json, success or failure.
 */
export async function runJevStep({ session, adapter, usage }: AgentDeps): Promise<StepLog> {
  if (!session.canCallModel()) {
    throw new Error(`Run is not active or the ${MAX_MODEL_CALLS_PER_LEVEL}-call budget is used up. Reset the level.`);
  }

  const { state, runInfo } = session;
  const request = buildJevRequest({
    state,
    callsUsed: runInfo.modelCalls,
    maxCalls: MAX_MODEL_CALLS_PER_LEVEL,
    recentSteps: session.recentSteps(HISTORY_WINDOW),
  });

  session.registerModelCall();
  const startedAt = Date.now();
  let response: JevResponse;
  try {
    response = await adapter.complete(request);
  } catch (error: unknown) {
    const message = errorMessage(error);
    usage.record({
      timestamp: new Date(startedAt).toISOString(),
      level: state.level,
      runId: runInfo.runId,
      adapter: adapter.name,
      model: null,
      success: false,
      error: message,
      durationMs: Date.now() - startedAt,
      usageReported: false,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      totalTokensSource: null,
    });
    return session.recordFailedDecision({ error: `JEV request failed: ${message}` });
  }

  usage.record({
    timestamp: new Date(startedAt).toISOString(),
    level: state.level,
    runId: runInfo.runId,
    adapter: adapter.name,
    model: response.model,
    success: true,
    error: null,
    durationMs: Date.now() - startedAt,
    usageReported: response.usage !== null,
    inputTokens: response.usage?.inputTokens ?? null,
    outputTokens: response.usage?.outputTokens ?? null,
    totalTokens: response.usage?.totalTokens ?? null,
    totalTokensSource: response.usage?.totalTokensSource ?? null,
  });

  const rawText = JSON.stringify(response.answers);
  const parsed = parseAnswers(response.answers);
  if (!parsed.ok) {
    return session.recordFailedDecision({ rawText, error: parsed.error });
  }
  const { analysis, prediction, action } = parsed.decision;
  return session.applyAction(action, 'jev', { analysis, prediction, rawText });
}
