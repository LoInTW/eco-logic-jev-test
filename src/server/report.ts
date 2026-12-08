import { join } from 'node:path';
import { LEVEL_IDS, type UsageSummary } from '../shared/types';
import type { RunRecord } from './game/session';
import { writeJsonFile } from './storage';

export interface RunSummary {
  readonly runId: string;
  readonly level: number;
  readonly result: RunRecord['result'];
  readonly modelCalls: number;
  readonly steps: number;
  readonly jevActions: number;
  readonly manualActions: number;
  readonly invalidDecisions: number;
  readonly startedAt: string;
  readonly endedAt: string | null;
}

export interface Report {
  readonly generatedAt: string;
  readonly adapter: string;
  readonly usage: UsageSummary;
  readonly levels: Readonly<Record<string, { attempts: number; wins: number; bestModelCalls: number | null }>>;
  readonly runs: readonly RunSummary[];
}

function summarizeRun(run: RunRecord): RunSummary {
  return {
    runId: run.runId,
    level: run.level,
    result: run.result,
    modelCalls: run.modelCalls,
    steps: run.steps.length,
    jevActions: run.steps.filter((s) => s.source === 'jev' && s.action !== null).length,
    manualActions: run.steps.filter((s) => s.source === 'manual').length,
    invalidDecisions: run.steps.filter((s) => s.source === 'jev' && s.action === null).length,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
  };
}

export function buildReport(adapter: string, usage: UsageSummary, runs: readonly RunRecord[]): Report {
  const ended = runs.filter((r) => r.endedAt !== null);
  const levels = Object.fromEntries(
    LEVEL_IDS.map((level) => {
      const attempts = ended.filter((r) => r.level === level);
      const wins = attempts.filter((r) => r.result === 'won');
      const best = wins.length > 0 ? Math.min(...wins.map((r) => r.modelCalls)) : null;
      return [String(level), { attempts: attempts.length, wins: wins.length, bestModelCalls: best }];
    }),
  );
  return { generatedAt: new Date().toISOString(), adapter, usage, levels, runs: ended.map(summarizeRun) };
}

/** Writes data/report.json. Called automatically every time a run ends. */
export function writeReport(dataDir: string, report: Report): string {
  const filePath = join(dataDir, 'report.json');
  writeJsonFile(filePath, report);
  return filePath;
}
