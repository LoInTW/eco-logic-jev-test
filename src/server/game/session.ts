import { join } from 'node:path';
import {
  MAX_MODEL_CALLS_PER_LEVEL,
  type Action,
  type GameState,
  type LevelId,
  type RunInfo,
  type RunResult,
  type StepLog,
  type StepSource,
} from '../../shared/types';
import { readJsonFile, writeJsonFile } from '../storage';
import { createLevel } from './levels';
import { step } from './simulation';

export interface RunRecord extends RunInfo {
  readonly steps: readonly StepLog[];
}

interface RunsFile {
  readonly runs: readonly RunRecord[];
}

function isRunsFile(value: unknown): value is RunsFile {
  return typeof value === 'object' && value !== null && Array.isArray((value as { runs?: unknown }).runs);
}

export interface StepMeta {
  readonly analysis?: string | null;
  readonly prediction?: string | null;
  readonly rawText?: string | null;
  readonly error?: string | null;
}

export type RunEndedListener = (run: RunRecord, allRuns: readonly RunRecord[]) => void;

/**
 * Holds the current level attempt ("run"). Each run has its own budget of model calls.
 * Every step (JEV or manual) is appended to data/runs.json so the full test log survives restarts.
 */
export class GameSession {
  private history: readonly RunRecord[];
  private run: RunRecord;
  private current: GameState;
  private runSeq = 0;
  private readonly filePath: string;

  constructor(dataDir: string, private readonly onRunEnded: RunEndedListener, level: LevelId = 1) {
    this.filePath = join(dataDir, 'runs.json');
    const loadedAt = new Date().toISOString();
    this.history = readJsonFile<RunsFile>(this.filePath, { runs: [] }, isRunsFile).runs.map((r) =>
      r.endedAt === null ? { ...r, endedAt: loadedAt, result: 'interrupted' as const } : r,
    );
    this.current = createLevel(level);
    this.run = this.newRun(level);
  }

  get state(): GameState {
    return this.current;
  }

  get runInfo(): RunInfo {
    const { steps: _steps, ...info } = this.run;
    return info;
  }

  get lastStep(): StepLog | null {
    return this.run.steps.at(-1) ?? null;
  }

  recentSteps(limit: number): readonly StepLog[] {
    return this.run.steps.slice(-limit);
  }

  get allRuns(): readonly RunRecord[] {
    return this.run.steps.length > 0 ? [...this.history, this.run] : this.history;
  }

  /** True while the level is still being played and the run has not been closed. */
  isActive(): boolean {
    return this.run.endedAt === null && this.current.status === 'playing';
  }

  canCallModel(): boolean {
    return this.isActive() && this.run.modelCalls < MAX_MODEL_CALLS_PER_LEVEL;
  }

  /** Counts a model request before it is sent so the budget can never be exceeded. */
  registerModelCall(): void {
    if (!this.canCallModel()) throw new Error('Model call budget exhausted or run not active.');
    this.run = { ...this.run, modelCalls: this.run.modelCalls + 1 };
  }

  applyAction(action: Action, source: StepSource, meta: StepMeta = {}): StepLog {
    if (!this.isActive()) throw new Error('Run is not active. Reset the level to play again.');
    const tickBefore = this.current.tick;
    this.current = step(this.current, action);
    return this.appendStep({ source, tickBefore, action, meta, events: this.current.events });
  }

  /** Logs a JEV decision cycle that did not produce an executable action. */
  recordFailedDecision(meta: StepMeta): StepLog {
    return this.appendStep({ source: 'jev', tickBefore: this.current.tick, action: null, meta, events: [] });
  }

  reset(level: LevelId): void {
    if (this.run.endedAt === null) this.endRun('reset');
    this.current = createLevel(level);
    this.run = this.newRun(level);
  }

  private newRun(level: LevelId): RunRecord {
    this.runSeq += 1;
    const startedAt = new Date().toISOString();
    return {
      runId: `L${level}-${startedAt.replace(/[:.]/g, '-')}-${this.runSeq}`,
      level,
      startedAt,
      endedAt: null,
      result: null,
      modelCalls: 0,
      maxModelCalls: MAX_MODEL_CALLS_PER_LEVEL,
      steps: [],
    };
  }

  private appendStep(input: {
    source: StepSource;
    tickBefore: number;
    action: Action | null;
    meta: StepMeta;
    events: readonly string[];
  }): StepLog {
    const log: StepLog = {
      index: this.run.steps.length + 1,
      timestamp: new Date().toISOString(),
      source: input.source,
      tickBefore: input.tickBefore,
      action: input.action,
      analysis: input.meta.analysis ?? null,
      prediction: input.meta.prediction ?? null,
      rawText: input.meta.rawText ?? null,
      error: input.meta.error ?? null,
      events: input.events,
      statusAfter: this.current.status,
    };
    this.run = { ...this.run, steps: [...this.run.steps, log] };
    const outcome = this.detectEnd();
    if (outcome) this.endRun(outcome);
    else this.persist();
    return log;
  }

  private detectEnd(): RunResult {
    if (this.current.status === 'won') return 'won';
    if (this.current.status === 'failed') return 'failed';
    if (this.run.modelCalls >= MAX_MODEL_CALLS_PER_LEVEL) return 'budget_exhausted';
    return null;
  }

  private endRun(result: Exclude<RunResult, null>): void {
    const ended: RunRecord = { ...this.run, endedAt: new Date().toISOString(), result };
    this.run = ended;
    // An untouched run that is simply reset is not worth keeping in the log.
    if (ended.steps.length === 0) return;
    this.history = [...this.history, ended];
    this.persist();
    this.onRunEnded(ended, this.history);
  }

  private persist(): void {
    const runs = this.run.endedAt === null && this.run.steps.length > 0 ? [...this.history, this.run] : this.history;
    writeJsonFile(this.filePath, { runs });
  }
}
