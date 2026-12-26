import { AppError } from '@pos/contracts';
import { newId } from '@pos/domain';
import type { App } from '../app.ts';

/**
 * Short-lived server memory for previews, totals and captured selections. Nothing here is business data. With a shared
 * database each item is also kept there until it expires, because the next request may reach another copy of the server.
 */
export class Stash<T> {
  private m = new Map<string, { v: T; owner: string; until: number; stored: number }>(); private app: App; private ttl: number; private prefix: string; private max: number;
  constructor(app: App, prefix: string, minutes: number, max = 200) { this.app = app; this.prefix = prefix; this.ttl = minutes * 60_000; this.max = max; }
  private sweep() { const now = Date.now(); for (const [k, x] of this.m) if (x.until < now || this.m.size > this.max) this.m.delete(k); }
  private async store(id: string, owner: string, v: T, until: number) { await this.app.db?.putBlob('shared', `${this.prefix}/${id}`, Buffer.from(JSON.stringify(v)), { owner, expires: until }); }
  async put(owner: string, v: T, id = newId(this.prefix)) { this.sweep(); const until = Date.now() + this.ttl; await this.store(id, owner, v, until); this.m.set(id, { v, owner, until, stored: until }); return id; }
  /** `latest` asks the shared database even when this server holds a copy, for items that are replaced under the same ID. */
  async peek(id: string, owner: string, o: { latest?: boolean } = {}): Promise<T | null> {
    const x = this.m.get(id); if (x && !(o.latest && this.app.db)) return x.owner !== owner || x.until < Date.now() ? null : x.v;
    const raw = await this.app.db?.blob('shared', `${this.prefix}/${id}`, owner); if (!raw) { this.m.delete(id); return null; }
    const v = JSON.parse(raw.toString('utf8')) as T; const until = Date.now() + this.ttl; this.sweep(); this.m.set(id, { v, owner, until, stored: 0 }); return v;
  }
  async get(id: string, owner: string, what = 'preview', o: { latest?: boolean } = {}): Promise<T> { const v = await this.peek(id, owner, o); if (!v) throw new AppError(409, 'PREVIEW_EXPIRED', `This ${what} has expired. Run it again.`); return v; }
  /** Keep an item that is still being looked at. The shared copy is only written again once half its time is over. */
  async touch(id: string) { const x = this.m.get(id); if (!x) return; x.until = Date.now() + this.ttl; if (this.app.db && x.stored < Date.now() + this.ttl / 2) { x.stored = x.until; await this.store(id, x.owner, x.v, x.until); } }
  async drop(id: string) { this.m.delete(id); await this.app.db?.dropBlob('shared', `${this.prefix}/${id}`); }
  expiry(id: string) { return new Date(this.m.get(id)?.until ?? 0).toISOString(); }
}
