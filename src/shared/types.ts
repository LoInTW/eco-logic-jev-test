// Types shared between the Fastify server and the Phaser client.

export const ACTIONS = ['MOVE_LEFT', 'MOVE_RIGHT', 'INTERACT', 'WAIT'] as const;
export type Action = (typeof ACTIONS)[number];

export const LEVEL_IDS = [1, 2] as const;
export type LevelId = (typeof LEVEL_IDS)[number];

export const MAX_MODEL_CALLS_PER_LEVEL = 20;

export type GameStatus = 'playing' | 'won' | 'failed';

export interface Pos {
  readonly x: number;
  readonly y: number;
}

export interface Crate extends Pos {
  readonly id: string;
  /** Consecutive ticks spent orthogonally next to a lit fire. Burns at 2. */
  readonly heat: number;
}

export interface Ice extends Pos {
  readonly id: string;
  /** Remaining melt ticks. Removed at 0. */
  readonly hp: number;
}

export interface Valve extends Pos {
  readonly open: boolean;
}

export interface Fire extends Pos {
  readonly lit: boolean;
}

/** Vertical water basin. Water fills rows [waterTop, bottom] inside columns [x0, x1]. */
export interface Pool {
  readonly x0: number;
  readonly x1: number;
  readonly bottom: number;
  /** Highest row the water can reach (smallest y). */
  readonly maxTop: number;
}

export interface GameState {
  readonly level: LevelId;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly tick: number;
  /** Rows of '#' (solid) and '.' (air). y = 0 is the top row. */
  readonly terrain: readonly string[];
  readonly player: Pos;
  readonly exit: Pos;
  readonly crates: readonly Crate[];
  readonly ices: readonly Ice[];
  readonly valve: Valve | null;
  readonly fire: Fire | null;
  readonly pool: Pool | null;
  /** Highest water row, or null when the pool is empty. */
  readonly waterTop: number | null;
  readonly status: GameStatus;
  readonly failReason: string | null;
  /** Human readable events produced by the most recent step. */
  readonly events: readonly string[];
}

export type StepSource = 'jev' | 'manual';

export interface StepLog {
  readonly index: number;
  readonly timestamp: string;
  readonly source: StepSource;
  readonly tickBefore: number;
  readonly action: Action | null;
  readonly analysis: string | null;
  readonly prediction: string | null;
  readonly rawText: string | null;
  readonly error: string | null;
  readonly events: readonly string[];
  readonly statusAfter: GameStatus;
}

/** 'interrupted' = the server stopped while the run was still in progress. */
export type RunResult = 'won' | 'failed' | 'budget_exhausted' | 'reset' | 'interrupted' | null;

export interface RunInfo {
  readonly runId: string;
  readonly level: LevelId;
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly result: RunResult;
  readonly modelCalls: number;
  readonly maxModelCalls: number;
}

export interface UsageStats {
  readonly calls: number;
  readonly successfulCalls: number;
  readonly failedCalls: number;
  /** Successful calls whose response carried no usable usage data. */
  readonly callsWithoutUsage: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
}

export interface UsageSummary {
  readonly byLevel: Readonly<Record<`${LevelId}`, UsageStats>>;
  readonly total: UsageStats;
}

export interface StateView {
  readonly state: GameState;
  readonly run: RunInfo;
  readonly lastStep: StepLog | null;
  readonly usage: UsageSummary;
  readonly adapter: string;
  readonly busy: boolean;
}

export interface ApiResponse<T> {
  readonly success: boolean;
  readonly data: T | null;
  readonly error: string | null;
}
