import type { ApiErrorBody, FieldIssue } from '@pos/contracts';

export class ApiError extends Error {
  status: number;
  code: string;
  fields: FieldIssue[];
  details: unknown;
  constructor(status: number, body: ApiErrorBody) {
    super(body.message);
    this.status = status;
    this.code = body.code;
    this.fields = body.fields ?? [];
    this.details = body.details;
  }
}
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');
export const isNetwork = (e: unknown) => e instanceof ApiError && e.status === 0;
/** One key per intended action. Reusing it makes a retry safe. */
export const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''));

let csrf = '';
export const setCsrf = (token: string) => { csrf = token; };
type Signal = 'signed-out' | 'locked';
let onSignal: (s: Signal) => void = () => undefined;
export const onSessionSignal = (fn: (s: Signal) => void) => { onSignal = fn; };
let confirmPassword: () => Promise<boolean> = async () => false;
export const setPasswordPrompt = (fn: () => Promise<boolean>) => { confirmPassword = fn; };

// Requests made while nobody is touching the screen must not keep the session awake.
let lastInput = Date.now();
export const lastInputAt = () => lastInput;
for (const e of ['pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(e, () => { lastInput = Date.now(); }, { capture: true, passive: true });

export interface CallOptions { key?: string; signal?: AbortSignal | undefined; headers?: Record<string, string> }
async function send(method: string, path: string, body: unknown, o: CallOptions): Promise<Response> {
  const headers: Record<string, string> = { accept: 'application/json', ...o.headers };
  if (method !== 'GET') headers['x-csrf-token'] = csrf;
  if (o.key) headers['idempotency-key'] = o.key;
  if (Date.now() - lastInput > 60_000) headers['x-background'] = '1';
  let payload: BodyInit | null = null;
  if (body instanceof Blob) { headers['content-type'] = 'application/octet-stream'; payload = body; }
  else if (body !== undefined && method !== 'GET') { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  try {
    return await fetch(`/api/v1${path}`, { method, headers, body: payload, credentials: 'same-origin', ...(o.signal ? { signal: o.signal } : {}) });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, { code: 'NETWORK', message: 'The store server cannot be reached. Check the connection.' });
  }
}
async function checked(method: string, path: string, body: unknown, o: CallOptions): Promise<Response> {
  const res = await send(method, path, body, o);
  if (res.ok) return res;
  const data = (await res.json().catch(() => null)) as ApiErrorBody | null;
  const err = new ApiError(res.status, data?.code ? data : { code: 'SERVER', message: res.status === 413 ? 'That file is too large for this server.' : res.status >= 500 ? 'The server had a problem. Nothing was changed.' : `Request failed (${res.status}).` });
  if (err.code === 'REAUTH_REQUIRED' && (await confirmPassword())) return checked(method, path, body, o);
  if (err.code === 'SIGNED_OUT') onSignal('signed-out');
  if (err.code === 'LOCKED') onSignal('locked');
  throw err;
}
const json = async <T,>(method: string, path: string, body?: unknown, o: CallOptions = {}) => (await checked(method, path, body, o)).json() as Promise<T>;
export const api = {
  get: <T,>(path: string, o?: CallOptions) => json<T>('GET', path, undefined, o),
  post: <T,>(path: string, body: unknown = {}, o?: CallOptions) => json<T>('POST', path, body, o),
  patch: <T,>(path: string, body: unknown, o?: CallOptions) => json<T>('PATCH', path, body, o),
  del: <T,>(path: string) => json<T>('DELETE', path, {}),
  upload: <T,>(path: string, file: File) => json<T>('POST', path, file, { headers: { 'x-filename': encodeURIComponent(file.name) } }),
  /** Downloads go through fetch so that permission errors show in the app instead of a blank tab. */
  async download(path: string) {
    const res = await checked('GET', path, undefined, {});
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'download';
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  },
};
/** Builds a query string, leaving out empty values. */
export const qs = (params: Record<string, string | number | boolean | null | undefined>) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : '';
};
