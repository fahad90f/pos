import { AppError } from '@pos/contracts';
import { newId } from '@pos/domain';

/** Short-lived server memory for previews and captured selections. Nothing here is business data. */
export class Stash<T> {
  private m = new Map<string, { v: T; owner: string; until: number }>(); private ttl: number; private prefix: string; private max: number; onDrop?: (id: string, v: T) => void;
  constructor(prefix: string, minutes: number, max = 200) { this.prefix = prefix; this.ttl = minutes * 60_000; this.max = max; }
  private sweep() { const now = Date.now(); for (const [k, x] of this.m) if (x.until < now || this.m.size > this.max) { this.m.delete(k); this.onDrop?.(k, x.v); } }
  put(owner: string, v: T, id = newId(this.prefix)) { this.sweep(); this.m.set(id, { v, owner, until: Date.now() + this.ttl }); return id; }
  peek(id: string, owner: string): T | null { const x = this.m.get(id); if (!x || x.owner !== owner || x.until < Date.now()) return null; return x.v; }
  get(id: string, owner: string, what = 'preview'): T { const v = this.peek(id, owner); if (!v) throw new AppError(409, 'PREVIEW_EXPIRED', `This ${what} has expired. Run it again.`); return v; }
  touch(id: string) { const x = this.m.get(id); if (x) x.until = Date.now() + this.ttl; }
  drop(id: string) { const x = this.m.get(id); if (x) { this.m.delete(id); this.onDrop?.(id, x.v); } }
  expiry(id: string) { return new Date(this.m.get(id)?.until ?? 0).toISOString(); }
}
