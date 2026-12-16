import { setTimeout as wait } from 'node:timers/promises';

// Node's fetch wraps transport failures in TypeError.cause. A reset, read
// timeout or generic "fetch failed" is NOT evidence that a POST went unsent.
function beforeConnect(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const cause = (error.cause ?? error) as NodeJS.ErrnoException;
  if (cause instanceof AggregateError) return cause.errors.length > 0 && cause.errors.every(beforeConnect);
  return ['EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT'].includes(cause?.code ?? '')
    || (cause?.code === 'ETIMEDOUT' && cause.syscall === 'connect');
}

export class NotSentError extends Error {}

/** Reuse the exact request, deadline and reservation. Never retry a whole
 * completion, which may contain several already billed messages. */
export async function sendModelRequest(send: () => Promise<Response>, signal: AbortSignal, shutdown?: AbortSignal): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    if (signal.aborted || shutdown?.aborted) throw new NotSentError();
    try { return await send(); }
    catch (error) {
      if (!beforeConnect(error)) throw error;
      if (attempt) throw new NotSentError();
      await wait(500, undefined, { signal: shutdown ? AbortSignal.any([signal, shutdown]) : signal })
        .catch(() => { throw new NotSentError(); });
    }
  }
}

/** Free source reads only. Leave throttling, Retry-After and source quotas to
 * the connectors. A lost response while reading has no model charge. */
export async function readSource(send: () => Promise<Response>, signal: AbortSignal): Promise<Response> {
  try {
    const response = await send();
    if (![502, 503, 504].includes(response.status) || response.headers.has('retry-after')
      || response.headers.get('x-should-retry') === 'false') return response;
    void response.body?.cancel().catch(() => undefined);
  } catch (error) {
    if (!beforeConnect(error) && !(error instanceof TypeError && error.cause instanceof Error)) throw error;
  }
  await wait(500, undefined, { signal });
  signal.throwIfAborted();
  return send();
}
