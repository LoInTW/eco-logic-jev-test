import type { JevAdapter, JevRequest, JevResponse, JevUsage } from './adapter';

/**
 * HTTP adapter for the TypeSafe System One API (POST /v1/systemone).
 *
 * Request body:  { model, state, questions }
 * Response body: { model, answers: { <key>: { type, choice, confidence, probabilities } }, usage: {...} }
 *
 * Response field locations are configurable dot-paths (JEV_RESPONSE_*_PATH, JEV_USAGE_*_PATH)
 * so a format change only needs a .env edit. A usage field whose path is unset, missing, or not a
 * non-negative integer is recorded as null - nothing is estimated.
 */

export interface HttpAdapterConfig {
  readonly url: string;
  readonly apiKey: string;
  readonly model: string;
  readonly timeoutMs: number;
  readonly authHeader: string;
  readonly authPrefix: string;
  readonly answersPath: string;
  readonly modelPath: string | null;
  readonly usagePaths: {
    readonly input: string | null;
    readonly output: string | null;
    readonly total: string | null;
  };
}

type FetchFn = typeof fetch;

/** Resolves "a.b.0.c" against a parsed JSON value. Returns undefined when any segment is missing. */
export function getPath(value: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc === null || typeof acc !== 'object') return undefined;
    return (acc as Record<string, unknown>)[key];
  }, value);
}

function readCount(body: unknown, path: string | null): number | null {
  if (!path) return null;
  const v = getPath(body, path);
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;
}

/**
 * Extracts usage strictly from what the API returned. Never estimates.
 * Each field the API reported is kept even when others are missing.
 */
export function extractUsage(body: unknown, paths: HttpAdapterConfig['usagePaths']): JevUsage | null {
  const input = readCount(body, paths.input);
  const output = readCount(body, paths.output);
  const reportedTotal = readCount(body, paths.total);
  if (input === null && output === null && reportedTotal === null) return null;
  if (reportedTotal !== null) {
    return { inputTokens: input, outputTokens: output, totalTokens: reportedTotal, totalTokensSource: 'reported' };
  }
  const canSum = input !== null && output !== null;
  return {
    inputTokens: input,
    outputTokens: output,
    totalTokens: canSum ? input + output : null,
    totalTokensSource: canSum ? 'sum_of_reported' : null,
  };
}

/** Removes the API key from any text that may be stored, shown or sent to the model. */
export function redactSecret(text: string, secret: string): string {
  return secret ? text.split(secret).join('[REDACTED]') : text;
}

export function buildRequestBody(config: HttpAdapterConfig, request: JevRequest): Record<string, unknown> {
  return { model: config.model, state: request.state, questions: request.questions };
}

export class HttpJevAdapter implements JevAdapter {
  readonly name = 'http';

  constructor(
    private readonly config: HttpAdapterConfig,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  async complete(request: JevRequest): Promise<JevResponse> {
    try {
      return await this.send(request);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(redactSecret(message, this.config.apiKey));
    }
  }

  private async send(request: JevRequest): Promise<JevResponse> {
    const { config } = this;
    const res = await this.fetchFn(config.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [config.authHeader]: `${config.authPrefix}${config.apiKey}`,
      },
      body: JSON.stringify(buildRequestBody(config, request)),
      signal: AbortSignal.timeout(config.timeoutMs),
    });

    const rawText = await res.text();
    if (!res.ok) {
      // Only status + a short snippet: never echo headers (they contain the API key).
      throw new Error(`JEV API responded ${res.status}: ${rawText.slice(0, 300)}`);
    }

    let body: unknown;
    try {
      body = JSON.parse(rawText);
    } catch {
      throw new Error('JEV API returned a non-JSON response.');
    }

    const answers = getPath(body, config.answersPath);
    if (answers === null || typeof answers !== 'object') {
      throw new Error(`No answers object found at JEV_RESPONSE_ANSWERS_PATH "${config.answersPath}".`);
    }
    const returnedModel = config.modelPath ? getPath(body, config.modelPath) : undefined;
    return {
      answers,
      usage: extractUsage(body, config.usagePaths),
      model: typeof returnedModel === 'string' ? returnedModel : config.model,
    };
  }
}
