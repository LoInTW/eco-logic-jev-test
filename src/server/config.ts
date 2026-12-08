import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { JevAdapter } from './jev/adapter';
import { HttpJevAdapter } from './jev/httpAdapter';
import { MockJevAdapter } from './jev/mockAdapter';

export interface ServerConfig {
  readonly port: number;
  readonly dataDir: string;
  readonly adapter: JevAdapter;
}

function optional(name: string): string | null {
  const v = process.env[name]?.trim();
  return v ? v : null;
}

function required(name: string): string {
  const v = optional(name);
  if (!v) throw new Error(`Missing required environment variable ${name} (needed when JEV_ADAPTER=http).`);
  return v;
}

function positiveInt(name: string, fallback: number): number {
  const raw = optional(name);
  if (raw === null) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer, got "${raw}".`);
  return n;
}

/** "Bearer" -> "Bearer " (.env values are trimmed, so the separating space is added here). */
export function normalizePrefix(prefix: string): string {
  return prefix === '' || prefix.endsWith(' ') ? prefix : `${prefix} `;
}

export function createAdapter(): JevAdapter {
  const kind = (optional('JEV_ADAPTER') ?? 'mock').toLowerCase();
  if (kind === 'mock') return new MockJevAdapter();
  if (kind !== 'http') throw new Error(`JEV_ADAPTER must be "mock" or "http", got "${kind}".`);
  return new HttpJevAdapter({
    url: required('JEV_API_URL'),
    apiKey: required('JEV_API_KEY'),
    model: optional('JEV_MODEL') ?? 'jev-latest',
    timeoutMs: positiveInt('JEV_TIMEOUT_MS', 30_000),
    authHeader: optional('JEV_AUTH_HEADER') ?? 'Authorization',
    authPrefix: normalizePrefix(optional('JEV_AUTH_PREFIX') ?? 'Bearer'),
    answersPath: optional('JEV_RESPONSE_ANSWERS_PATH') ?? 'answers',
    modelPath: optional('JEV_RESPONSE_MODEL_PATH') ?? 'model',
    usagePaths: {
      input: optional('JEV_USAGE_INPUT_PATH'),
      output: optional('JEV_USAGE_OUTPUT_PATH'),
      total: optional('JEV_USAGE_TOTAL_PATH'),
    },
  });
}

/** Loads .env (if present) and validates configuration. Fails fast with a clear message. */
export function loadConfig(): ServerConfig {
  if (existsSync('.env')) process.loadEnvFile('.env');
  return {
    port: positiveInt('PORT', 3000),
    dataDir: resolve(optional('DATA_DIR') ?? 'data'),
    adapter: createAdapter(),
  };
}
