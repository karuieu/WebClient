/** A failed API response that keeps its status, so the UI can tell an expired session from other failures. */
export class HttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

export class RateLimitError extends Error {
  resetAt?: string;
  code?: string;

  constructor(message: string, resetAt?: string, code?: string) {
    super(message);
    this.name = "RateLimitError";
    this.resetAt = resetAt;
    this.code = code;
  }
}

export function limitOf(error: unknown): { code?: string; resetAt?: string } {
  return error instanceof RateLimitError ? { code: error.code, resetAt: error.resetAt } : {};
}

export function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
}

// The answer's signature didn't check out against the attested model, so whoever relayed it may have written it.
export class UnverifiedAnswerError extends Error {
  constructor() {
    super("Karui couldn't verify that this answer came from the attested model, so it was discarded. Try again.");
    this.name = "UnverifiedAnswerError";
  }
}

export class StoppedError extends Error {
  constructor() {
    super("Stopped");
    this.name = "StoppedError";
  }
}

export function throwIfStopped(signal?: AbortSignal): void {
  if (signal?.aborted) throw new StoppedError();
}
