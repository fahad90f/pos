import { can, type Me, type Permission } from '@pos/contracts';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, api, lastInputAt, onSessionSignal, setCsrf } from './api.ts';
import { setFormat } from './format.ts';
import { client, refreshTopics } from './query.ts';

interface Session { state: 'loading' | 'ready' | 'failed'; me: Me | null; error: ApiError | null; online: boolean; setMe: (m: Me | null) => void; reload: () => Promise<void> }
const Ctx = createContext<Session>(null!);
export const useSession = () => useContext(Ctx);
/** The signed-in account. Only used below a gate that guarantees it exists. */
export const useMe = () => useContext(Ctx).me!;
export const useCan = () => { const me = useMe(); return (p: Permission) => can(me.user.role, p); };

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setRaw] = useState<Me | null>(null);
  const [state, setState] = useState<Session['state']>('loading');
  const [error, setError] = useState<ApiError | null>(null);
  const [online, setOnline] = useState(false);
  const signedIn = useRef(false);
  // Forget one person's data when they leave. With nobody signed in there is nothing to forget, and clearing would strand a page that is still loading.
  const setMe = useCallback((m: Me | null) => { if (m) { setCsrf(m.csrf); setFormat(m.config); } else if (signedIn.current) client.clear(); signedIn.current = !!m; setRaw(m); setState('ready'); setError(null); }, []);
  const reload = useCallback(async () => {
    try { setMe(await api.get<Me>('/auth/me')); }
    catch (e) { const x = e as ApiError; if (x.status === 401) setMe(null); else { setError(x); setState((s) => (s === 'loading' ? 'failed' : s)); } }
  }, [setMe]);
  useEffect(() => { onSessionSignal((s) => { if (s === 'signed-out') setMe(null); else setRaw((m) => (m ? { ...m, locked: true } : m)); }); void reload(); }, [reload, setMe]);

  /* Live updates: the server only says which kinds of records changed; screens then ask again. */
  const uid = me?.user.id;
  const wasOffline = useRef(false);
  useEffect(() => {
    if (!uid) return;
    let es: EventSource | null = null; let timer = 0; let stopped = false;
    const open = () => {
      es = new EventSource('/api/v1/events');
      es.addEventListener('hello', () => { setOnline(true); if (wasOffline.current) { wasOffline.current = false; void client.invalidateQueries(); void reload(); } });
      es.addEventListener('change', (e) => { const d = JSON.parse((e as MessageEvent<string>).data) as { topics: string[] }; void refreshTopics(d.topics); if (d.topics.includes('settings') || d.topics.includes('shifts')) void reload(); });
      es.addEventListener('signed-out', () => setMe(null));
      es.onerror = () => { setOnline(false); wasOffline.current = true; es?.close(); if (!stopped) timer = window.setTimeout(open, 2000); };
    };
    open();
    const gone = () => { setOnline(false); wasOffline.current = true; }; window.addEventListener('offline', gone);
    return () => { stopped = true; clearTimeout(timer); es?.close(); window.removeEventListener('offline', gone); };
  }, [uid, reload, setMe]);

  const idle = me?.config.idleLockMinutes; const locked = me?.locked;
  useEffect(() => {
    if (!idle || locked) return;
    const t = setInterval(() => { if (Date.now() - lastInputAt() > idle * 60_000) api.post<Me>('/auth/lock').then(setMe, () => undefined); }, 15_000);
    return () => clearInterval(t);
  }, [idle, locked, setMe]);

  const value = useMemo(() => ({ state, me, error, online, setMe, reload }), [state, me, error, online, setMe, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
