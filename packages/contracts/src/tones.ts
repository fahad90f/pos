/**
 * Backgrounds for the boxes of products, in the order in which products get them by themselves, so that neighbours look different.
 * All are light enough for the dark text, the grey text and the red of "Sold out" to stay readable (4.5:1 or more).
 */
export const TONES = [
  { key: 'sky', label: 'Sky blue', color: '#b9e8ff' }, { key: 'peach', label: 'Peach', color: '#ffd7b5' }, { key: 'mint', label: 'Mint', color: '#b6f1d6' }, { key: 'pink', label: 'Pink', color: '#ffd2ed' },
  { key: 'lemon', label: 'Lemon', color: '#fced95' }, { key: 'lilac', label: 'Lilac', color: '#e8d7fd' }, { key: 'lime', label: 'Lime', color: '#d1f2aa' }, { key: 'coral', label: 'Coral', color: '#ffd1c7' },
  { key: 'aqua', label: 'Aqua', color: '#a7edec' }, { key: 'sand', label: 'Sand', color: '#eddfc2' }, { key: 'ice', label: 'Ice', color: '#e2f5fc' }, { key: 'stone', label: 'Grey', color: '#dbe0de' },
] as const;
const colors = new Map<string, string>(TONES.map((t) => [t.key, t.color]));
export const isTone = (x: string) => colors.has(x);
/** The chosen background, or the one that follows from a product's place in the catalog. */
export const toneOf = (chosen: string | null | undefined, place: number): string => (chosen && colors.has(chosen) ? chosen : TONES[place % TONES.length]!.key);
export const toneColor = (key: string): string => colors.get(key) ?? TONES[0].color;
