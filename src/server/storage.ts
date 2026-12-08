import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Reads a JSON file. Returns `fallback` when the file does not exist.
 * Throws a descriptive error when the file exists but is corrupt, so data is never silently lost.
 */
export function readJsonFile<T>(filePath: string, fallback: T, isValid: (value: unknown) => value is T): T {
  if (!existsSync(filePath)) return fallback;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot parse ${filePath}: ${reason}. Fix or move the file and restart.`);
  }
  if (!isValid(parsed)) {
    throw new Error(`Unexpected content in ${filePath}. Fix or move the file and restart.`);
  }
  return parsed;
}

/** Writes JSON atomically (temp file + rename) so a crash never leaves a half-written file. */
export function writeJsonFile(filePath: string, value: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  renameSync(tmp, filePath);
}
