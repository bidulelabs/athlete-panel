export class AppError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public details?: unknown,
  ) {
    super(message);
  }
}
export class RateLimitError extends AppError {
  constructor(
    public readonly retryAfterSeconds: number,
    message = 'Too many connection requests.',
  ) {
    super('rate_limited', `${message} Try again in ${retryAfterSeconds} seconds.`, 429, {
      retryAfterSeconds,
    });
  }
}
export function assert(
  condition: unknown,
  code: string,
  message: string,
  status = 400,
): asserts condition {
  if (!condition) throw new AppError(code, message, status);
}

/** For logs: names and codes only, since messages may contain provider or private data. */
export function errorDiagnostics(error: unknown) {
  if (!(error instanceof Error)) return { type: 'Unknown' };
  const { code } = error as { code?: unknown };
  const identifier = /^\w{1,64}$/;
  return {
    type: typeof error.name === 'string' && identifier.test(error.name) ? error.name : 'Error',
    ...(typeof code === 'string' && identifier.test(code) && { code }),
  };
}
