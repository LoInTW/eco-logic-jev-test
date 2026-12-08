/**
 * The ONLY contract the game relies on when talking to JEV.
 *
 * JEV (TypeSafe "System One") is a decision model: it receives a structured `state`
 * plus typed `questions` and returns structured `answers` - not free text.
 * A concrete adapter is responsible for:
 *   - sending exactly one request,
 *   - returning the raw `answers` object (validated later by prompt.ts),
 *   - returning usage numbers exactly as the API reported them, or null. Never estimated.
 */

export interface ChoiceQuestion {
  readonly type: 'choice';
  readonly instructions: string;
  /** Option key -> description. The answer's `choice` is one of these keys. */
  readonly criteria: Readonly<Record<string, string>>;
}

export interface JevRequest {
  /** Structured context: plain JSON (objects, arrays of text, strings). */
  readonly state: Readonly<Record<string, unknown>>;
  readonly questions: Readonly<Record<string, ChoiceQuestion>>;
}

/** Each field is null when the API did not report it. At least one field is non-null. */
export interface JevUsage {
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  /** Total as reported by the API, or input + output when only those two were reported. */
  readonly totalTokens: number | null;
  readonly totalTokensSource: 'reported' | 'sum_of_reported' | null;
}

export interface JevResponse {
  /** Untrusted answers object from the API, keyed by question key. */
  readonly answers: unknown;
  readonly usage: JevUsage | null;
  /** Model id as returned by the API (falls back to the configured id). */
  readonly model: string | null;
}

export interface JevAdapter {
  /** Short name stored in usage records, e.g. "http" or "mock". */
  readonly name: string;
  /** Sends exactly one model request. Throws on transport / API errors. */
  complete(request: JevRequest): Promise<JevResponse>;
}
