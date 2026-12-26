import { QueryClient, keepPreviousData, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, isNetwork, newKey } from './api.ts';

export const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: (n, e) => isNetwork(e) && n < 2 } } });

/** Reads one endpoint. `topics` name the kinds of records it depends on, so live changes refresh it. */
export function useGet<T>(path: string | null, topics: string[] = [], o: { keep?: boolean } = {}) {
  return useQuery<T>({ queryKey: [path], queryFn: ({ signal }) => api.get<T>(path!, { signal }), enabled: path !== null, meta: { topics }, ...(o.keep === false ? {} : { placeholderData: keepPreviousData }) });
}
export const refreshTopics = (topics: string[]) => client.invalidateQueries({ predicate: (q) => ((q.meta?.['topics'] as string[] | undefined) ?? []).some((t) => topics.includes(t)) });

/** Runs one action at a time and keeps its error next to the button that caused it. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true); setError(null);
    try { return await fn(); }
    catch (e) { if (live.current) setError(e instanceof ApiError ? e : new ApiError(500, { code: 'APP', message: e instanceof Error ? e.message : 'Something went wrong.' })); return undefined; }
    finally { if (live.current) setBusy(false); }
  }, []);
  return { busy, error, setError, run };
}
export function useDebounced<T>(value: T, ms = 180) {
  const [v, set] = useState(value);
  useEffect(() => { const t = setTimeout(() => set(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}
/** Sends one intended action under one key until the server gives a definite answer, so pressing again never repeats it. */
export function useOnce() {
  const key = useRef(newKey());
  return useCallback(async <T,>(fn: (key: string) => Promise<T>): Promise<T> => {
    try { const r = await fn(key.current); key.current = newKey(); return r; }
    catch (e) {
      if (isNetwork(e)) throw new ApiError(0, { code: 'NETWORK', message: 'No answer from the server, so this may or may not be saved. Press again to check; it is never recorded twice.' });
      if (!(e instanceof ApiError && e.status >= 500)) key.current = newKey();
      throw e;
    }
  }, []);
}
