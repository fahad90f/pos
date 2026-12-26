interface Entry { word: string; at: number[] }

/**
 * Which items contain which word, so a search reads the likely items instead of all of them.
 * It only ever grows. The caller checks every candidate against the item's current text, so an
 * entry left from an old name costs a moment but can never show a wrong result.
 */
export class WordIndex {
  private ids: string[] = []; private slot = new Map<string, number>(); private seen: string[] = [];
  private words = new Map<string, Entry>(); private byStart = new Map<string, Entry[]>(); private pending = new Set<string>();
  get waiting() { return this.pending.size; }
  touch(id: string) { this.pending.add(id); }
  /** Read the text of up to `max` changed items. */
  catchUp(text: (id: string) => string, max = Infinity) {
    let n = 0;
    for (const id of this.pending) {
      if (n++ >= max) return; this.pending.delete(id); let at = this.slot.get(id); if (at === undefined) { at = this.ids.push(id) - 1; this.slot.set(id, at); }
      const now = text(id); const old = this.seen[at]; if (now === old) continue; this.seen[at] = now; const had = old === undefined ? null : new Set(old.split(' '));
      for (const w of new Set(now.split(' '))) {
        if (!w || had?.has(w)) continue; const e = this.words.get(w); if (e) { e.at.push(at); continue; }
        const made = { word: w, at: [at] }; this.words.set(w, made); const start = w.slice(0, 2); const list = this.byStart.get(start); if (list) list.push(made); else this.byStart.set(start, [made]);
      }
    }
  }
  /** Items that may match every token, in catalog order, or null when more than `max` would have to be checked. */
  candidates(tokens: string[], max: number): string[] | null {
    let best: Entry[] | null = null; let size = max + 1;
    for (const t of tokens) {
      const one = this.words.get(t); const list = t.length === 1 ? (one ? [one] : []) : (this.byStart.get(t.slice(0, 2)) ?? []); const mine: Entry[] = []; let n = 0;
      for (const e of list) if (e.word.startsWith(t)) { mine.push(e); n += e.at.length; if (n >= size) break; }
      if (n < size) { best = mine; size = n; }
    }
    if (!best) return null; const all = new Int32Array(size); let i = 0; for (const e of best) { all.set(e.at, i); i += e.at.length; } all.sort();
    const out: string[] = []; let last = -1; for (const x of all) { if (x !== last) out.push(this.ids[x]!); last = x; } return out;
  }
}
/** One letter must be a whole word (size M); anything longer matches the start of a word. `text` is space-delimited. */
export const hasWord = (text: string, token: string) => text.includes(token.length === 1 ? ` ${token} ` : ` ${token}`);
/** Adds the words of codes, so "blk" finds TEE-BLK-M. */
export const spreadWords = (text: string) => { const plain = ` ${text.toLowerCase().replace(/\s+/g, ' ').trim()} `; const split = plain.replace(/[-_/.]+/g, ' ').replace(/ +/g, ' '); return split === plain ? plain : `${plain.slice(0, -1)}${split}`; };
