import { join } from 'node:path';
import { LEVEL_IDS, type LevelId, type UsageStats, type UsageSummary } from '../shared/types';
import { readJsonFile, writeJsonFile } from './storage';

/**
 * Records every JEV model request that was actually sent.
 *
 * Token numbers come ONLY from the usage data returned by the JEV API (via the adapter).
 * Nothing is estimated: when the API returns no usage, tokens are stored as null and the
 * call is counted under `callsWithoutUsage`.
 */

export type TotalTokensSource = 'reported' | 'sum_of_reported';

export interface UsageRecord {
  readonly id: number;
  readonly timestamp: string;
  readonly level: LevelId;
  readonly runId: string;
  readonly adapter: string;
  readonly model: string | null;
  readonly success: boolean;
  readonly error: string | null;
  readonly durationMs: number;
  readonly usageReported: boolean;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly totalTokens: number | null;
  readonly totalTokensSource: TotalTokensSource | null;
}

export type NewUsageRecord = Omit<UsageRecord, 'id'>;

interface UsageFile {
  readonly records: readonly UsageRecord[];
}

function isUsageFile(value: unknown): value is UsageFile {
  return typeof value === 'object' && value !== null && Array.isArray((value as { records?: unknown }).records);
}

const EMPTY_STATS: UsageStats = {
  calls: 0,
  successfulCalls: 0,
  failedCalls: 0,
  callsWithoutUsage: 0,
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
};

function addRecord(stats: UsageStats, r: UsageRecord): UsageStats {
  return {
    calls: stats.calls + 1,
    successfulCalls: stats.successfulCalls + (r.success ? 1 : 0),
    failedCalls: stats.failedCalls + (r.success ? 0 : 1),
    callsWithoutUsage: stats.callsWithoutUsage + (r.success && !r.usageReported ? 1 : 0),
    inputTokens: stats.inputTokens + (r.inputTokens ?? 0),
    outputTokens: stats.outputTokens + (r.outputTokens ?? 0),
    totalTokens: stats.totalTokens + (r.totalTokens ?? 0),
  };
}

/** Per-level statistics plus a grand total. */
export function summarizeUsage(records: readonly UsageRecord[]): UsageSummary {
  const byLevel = Object.fromEntries(
    LEVEL_IDS.map((level) => [String(level), records.filter((r) => r.level === level).reduce(addRecord, EMPTY_STATS)]),
  ) as Record<`${LevelId}`, UsageStats>;
  return { byLevel, total: records.reduce(addRecord, EMPTY_STATS) };
}

export class UsageStore {
  private records: readonly UsageRecord[];
  readonly filePath: string;

  constructor(dataDir: string) {
    this.filePath = join(dataDir, 'usage.json');
    this.records = readJsonFile<UsageFile>(this.filePath, { records: [] }, isUsageFile).records;
  }

  record(entry: NewUsageRecord): UsageRecord {
    const saved: UsageRecord = { ...entry, id: this.records.length + 1 };
    this.records = [...this.records, saved];
    writeJsonFile(this.filePath, { records: this.records });
    return saved;
  }

  all(): readonly UsageRecord[] {
    return this.records;
  }

  summary(): UsageSummary {
    return summarizeUsage(this.records);
  }
}
