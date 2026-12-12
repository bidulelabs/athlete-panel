'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ReloadableRequestError,
  responseErrorCode,
  useAction,
  type PluginPageProps,
} from '@athlete-panel/ui';
import {
  raceMutationResultSchema,
  raceUploadInputSchema,
  responseError,
  type RaceAnalysis,
  type RaceUploadInput,
} from '@athlete-panel/contracts';

const nothingElseToReload = async () => {};
const uploadNotConfirmedError = () =>
  new ReloadableRequestError(
    'The server did not confirm the upload. The file may have been saved. Reload saved data to check before trying again.',
    nothingElseToReload,
  );
export function withAnalysisReload(error: unknown, reloadAnalysis: () => Promise<unknown>) {
  if (!(error instanceof ReloadableRequestError)) return error;
  return new ReloadableRequestError(error.message, async () => {
    await error.reload();
    if (!(await reloadAnalysis())) throw new Error('Unable to reload course analysis.');
  });
}
export function useRaceAction(reload: () => Promise<unknown>) {
  const { busy, error, setError, run } = useAction();
  const runWithReload = (action: () => Promise<unknown>) =>
    run(() =>
      action().catch((cause: unknown) => {
        throw withAnalysisReload(cause, reload);
      }),
    );
  return { busy, error, setError, run: runWithReload };
}

export function useRaceAnalysis(raceId: string, request: PluginPageProps['request']) {
  const [value, setValue] = useState<RaceAnalysis | null>(null),
    [error, setError] = useState<string | null>(null),
    [loading, setLoading] = useState(true);
  const sequence = useRef(0);
  const latestRequest = useRef(request);
  latestRequest.current = request;
  const reload = useCallback(async () => {
    const token = ++sequence.current;
    setLoading(true);
    setError(null);
    try {
      const result = await latestRequest.current('race-analysis', 'analysis', { raceId });
      if (token === sequence.current) setValue(result);
      return result;
    } catch (cause) {
      if (token === sequence.current)
        setError(cause instanceof Error ? cause.message : 'Unable to load this course.');
      return null;
    } finally {
      if (token === sequence.current) setLoading(false);
    }
  }, [raceId]);
  useEffect(() => {
    setValue(null);
    void reload();
    return () => {
      sequence.current++;
    };
  }, [reload]);
  return { value, error, loading, reload };
}
export async function uploadRaceFile(file: File, input: RaceUploadInput) {
  const form = new FormData();
  form.set('file', file);
  form.set('metadata', JSON.stringify(raceUploadInputSchema.parse(input)));
  const response = await fetch('/api/plugins/race-analysis/uploads/track', {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(60000),
  }).catch(() => {
    throw uploadNotConfirmedError();
  });
  const body: unknown = await response.json().catch(() => null);
  if (body === null || response.status >= 500) throw uploadNotConfirmedError();
  if (!response.ok) {
    const message = responseError(body, 'The upload failed. Your file selection has been kept.');
    throw responseErrorCode(body) === 'STALE_REVISION'
      ? new ReloadableRequestError(message, nothingElseToReload)
      : new Error(message);
  }
  const mutationResult = raceMutationResultSchema.safeParse(body);
  if (!mutationResult.success) throw uploadNotConfirmedError();
  return mutationResult.data;
}
