import { randomBytes } from 'node:crypto';
import { APPEND_ONLY, OWN_TABLES, TABLES, notFound, type Rec, type Role, type TableName } from '@pos/contracts';
import type { Change, State, View } from './state.ts';
import { stamp, type Stamp } from './time.ts';

export interface Actor { id: string; name: string; role: Role }
export const SYSTEM: Actor = { id: 'system', name: 'System', role: 'ADMIN' };
const ALPHA = '0123456789abcdefghjkmnpqrstvwxyz';
export function newId(prefix: string): string {
  let r = '';
  for (const b of randomBytes(12)) r += ALPHA[b & 31];
  return `${prefix}_${Date.now().toString(36)}${r}`;
}

/** One transaction: reads fall through to committed state, writes stay here until the journal commits them. */
export class Tx implements View {
  readonly changes = new Map<string, Change>();
  /** Codes claimed by this transaction, so two new items in one batch cannot share one. */
  readonly claimedTokens = new Map<string, string>();
  /**
   * When set, every committed record and code this transaction looked at. Bulk jobs are prepared outside
   * the writer; the writer then only confirms that nothing they read has been replaced since.
   */
  reads: Map<string, unknown> | null = null;
  readonly stamp: Stamp;
  readonly state: State; readonly actor: Actor; readonly now: Date; readonly requestId: string;
  constructor(state: State, actor: Actor, now = new Date(), requestId = '') {
    this.state = state; this.actor = actor; this.now = now; this.requestId = requestId;
    this.stamp = stamp(now, state.settings?.timeZone ?? 'Asia/Karachi');
  }
  get<T extends TableName>(t: T, id: string): Rec<T> | undefined {
    const c = this.changes.get(`${t}/${id}`);
    if (c) return (c.r ?? undefined) as Rec<T> | undefined;
    const r = this.state.get(t, id);
    if (this.reads && !this.reads.has(`${t}/${id}`)) this.reads.set(`${t}/${id}`, r);
    return r;
  }
  /** Which item a scan token (SKU or barcode, normalised) already belongs to. */
  tokenOwner(token: string): string | undefined {
    const c = this.claimedTokens.get(token); if (c) return c;
    const r = this.state.tokenIndex.get(token);
    if (this.reads && !this.reads.has(`#token/${token}`)) this.reads.set(`#token/${token}`, r);
    return r;
  }
  comboOwner(productId: string, comboKey: string): string | undefined {
    const k = `${productId}|${comboKey}`; const c = this.claimedTokens.get(k); if (c) return c;
    const r = this.state.comboIndex.get(k);
    if (this.reads && !this.reads.has(`#combo/${k}`)) this.reads.set(`#combo/${k}`, r);
    return r;
  }
  /** Look up an ID through a unique index of the committed state. */
  lookup(index: 'productByCode' | 'attributeByKey' | 'categoryByNorm' | 'brandByNorm', key: string): string | undefined {
    const r = this.state[index].get(key);
    if (this.reads && !this.reads.has(`#${index}/${key}`)) this.reads.set(`#${index}/${key}`, r);
    return r;
  }
  readsStillCurrent(): boolean {
    if (!this.reads) return true;
    for (const [k, r] of this.reads) {
      const at = k.indexOf('/'); const t = k.slice(0, at); const id = k.slice(at + 1);
      const now = t === '#token' ? this.state.tokenIndex.get(id) : t === '#combo' ? this.state.comboIndex.get(id) : t[0] === '#' ? this.state[t.slice(1) as 'productByCode'].get(id) : this.state.get(t as TableName, id);
      if (now !== r) return false;
    }
    return true;
  }
  must<T extends TableName>(t: T, id: string, label: string): Rec<T> { const r = this.get(t, id); if (!r) throw notFound(label); return r; }
  put<T extends TableName>(t: T, rec: Rec<T>): Rec<T> {
    const id = (rec as { id: string }).id;
    if (APPEND_ONLY.has(t) && this.get(t, id)) throw new Error(`${t} records are immutable (${id})`);
    this.changes.set(`${t}/${id}`, { t, id, r: rec });
    return rec;
  }
  del(t: TableName, id: string) {
    if (APPEND_ONLY.has(t)) throw new Error(`${t} records cannot be deleted`);
    this.changes.set(`${t}/${id}`, { t, id, r: null });
  }
  /** Update a versioned record. */
  update<T extends TableName>(t: T, rec: Rec<T>, patch: Partial<Rec<T>>): Rec<T> {
    const r = { ...rec, ...patch, version: (rec as { version: number }).version + 1, updatedAt: this.stamp.at } as Rec<T>;
    return this.put(t, r);
  }
  fresh() { return { version: 1, createdAt: this.stamp.at, updatedAt: this.stamp.at }; }
  posted() { return { ...this.stamp, actorId: this.actor.id, actorName: this.actor.name }; }
  next(counterId: string, by = 1): number {
    const value = (this.get('counters', counterId)?.value ?? 0) + by;
    this.put('counters', { id: counterId, value });
    return value;
  }
  /** The mark a linked PC puts into every number it gives out, such as W1. Without internet it cannot ask which number is free, so it has a series of its own. */
  get mark(): string { const l = this.state.get('link', 'link'); return l ? `${l.code}-` : ''; }
  /** Yearly document number such as MAIN-2026-000001, or MAIN-W1-2026-000001 on a linked PC. Allocated inside the writer, so it is never reused. */
  docNumber(kind: string): string {
    const code = this.state.settings?.storeCode ?? 'MAIN'; const year = this.stamp.businessDate.slice(0, 4);
    const n = this.next(`doc:${kind}:${year}`);
    return `${code}-${kind === 'INV' ? '' : `${kind}-`}${this.mark}${year}-${String(n).padStart(6, '0')}`;
  }
  /** Take over a record from another copy of the shop exactly as it is. The usual rules were applied where it was made. */
  take(t: TableName, id: string, r: unknown) { this.changes.set(`${t}/${id}`, { t, id, r }); }
  audit(action: string, target: string, targetLabel: string, details: Record<string, unknown> = {}, outcome: 'OK' | 'DENIED' | 'FAILED' = 'OK') {
    this.put('audit', { id: newId('aud'), at: this.stamp.at, actorId: this.actor.id, actorName: this.actor.name, action, target, targetLabel, outcome, requestId: this.requestId, details });
  }
  /** Validate every written record against its schema before it can reach the disk. */
  finish(): Change[] { return [...this.changes.values()].map((c) => this.sealed(c)); }
  /** This transaction only takes over what another copy of the shop recorded, so there is nothing to send back. */
  taking = false;
  sealed(c: Change): Change {
    if (c.r === null) return c; const r = validateRecord(c.t, c.r); const b = this.taking || OWN_TABLES.has(c.t) || APPEND_ONLY.has(c.t) || !this.state.get('link', 'link') ? undefined : this.state.get(c.t, c.id);
    return b ? { ...c, r, b } : { ...c, r };
  }
}
export function validateRecord(t: TableName, r: unknown): unknown {
  const p = TABLES[t].safeParse(r);
  if (!p.success) throw new Error(`Invalid ${t} record ${(r as { id?: string })?.id}: ${p.error.issues.slice(0, 3).map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  return p.data;
}
